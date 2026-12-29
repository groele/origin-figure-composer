"""用离线工作台批量处理拼图工程、图片目录和 Office 内嵌位图。"""
from __future__ import annotations

import argparse
from contextlib import closing
import hashlib
from importlib.metadata import version
from io import BytesIO
import json
import math
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import sys
from tempfile import TemporaryDirectory
from time import monotonic

HERE = Path(__file__).resolve()
IMAGES = {'.png', '.jpeg', '.jpg', '.webp'}
OFFICE = {'.pptx', '.docx', '.xlsx'}
MB = 1024**2
FORMATS = ('pptx', 'svg', 'png', 'pdf')
DELTA = {'width': '轴框宽差', 'height': '轴框高差', 'text': '字高差', 'left': '左边距差', 'bottom': '下边距差'}
PROOF = 'figure-proof.json'
MANIFEST = 'manifest.json'


class JobError(Exception):
    """Only include safe, actionable messages without paths or document data."""


def require(condition, message):
    if not condition:
        raise JobError(message)


def digest(path, *, copy_to=None, limit=None):
    """Hash while snapshotting. A modified input cannot poison a cache entry."""
    size = 0
    h = hashlib.sha256()
    with path.open('rb') as src:
        for block in iter(lambda: src.read(MB), b''):
            size += len(block)
            if limit is not None:
                require(size <= limit, '输入超过大小限制，请降低分辨率或拆分任务。')
            h.update(block)
            if copy_to is not None:
                copy_to.write(block)
    return h.hexdigest(), size


def natural_order(path):
    parts = re.split(r'([0-9]+)', path.name.casefold())
    return [int(p) if i % 2 else p for i, p in enumerate(parts)], path.name


def snapshot(source, temp, key):
    require(not source.is_symlink(), '请直接指定输入文件或目录，避免符号链接。')
    if source.is_dir():
        kind, budget = 'images', 32 * MB
        files = []
        for entry in source.iterdir():
            if not entry.name.startswith('.') and entry.suffix.lower() in IMAGES:
                require(entry.is_file() and not entry.is_symlink(), '图片目录含无效文件或链接。')
                files.append(entry)
                require(len(files) <= 26, '每个图片目录最多 26 张图。')
        require(files, '目录内没有可用的 PNG、JPEG 或 WebP 图片。')
        files.sort(key=natural_order)
    else:
        require(source.is_file(), '找不到输入文件。')
        suffix = source.suffix.lower()
        require(suffix in IMAGES | OFFICE | {'.json'}, '请指定拼图 JSON、图片、图片目录或 Office 文件。')
        kind, budget = (('project', 48 * MB) if suffix == '.json' else
                        ('office', 128 * MB) if suffix in OFFICE else ('images', 32 * MB))
        files = [source]
    staged, marks = [], []
    for i, file in enumerate(files):
        path = temp / f'input-{i:02d}{file.suffix.lower()}'
        with path.open('xb') as stream:
            fingerprint, size = digest(file, copy_to=stream, limit=budget)
        require(size > 0, '输入文件为空。')
        budget -= size
        marks.append([path.suffix, fingerprint])
        staged.append(path)
    payload = json.dumps([key, kind, marks], sort_keys=True).encode()
    return kind, staged, hashlib.sha256(payload).hexdigest()


def wait_ui(page, message):
    page.locator('#collage:not([aria-busy])').wait_for(state='attached')
    require(not page.locator('#mcStatus.problem').count(), message)


def download(page, control, target):
    button = page.locator('#mc'+control)
    require(button.is_enabled(), '无法导出。请检查空面板、版式、标题长度和 PNG 像素上限。')
    with page.expect_download() as event:
        button.click()
    item = event.value
    item.save_as(target)
    item.delete()
    wait_ui(page, '工作台生成文件失败，请核对输入大小和可用内存。')
    require(target.stat().st_size > 0, '工作台导出文件为空。')


def print_pdf(context, svg, destination, size, timeout):
    """Print only the exported inline SVG. Keep captions as PDF text.

    Chromium rounds paper sizes to device units. Print on slightly oversized
    paper, then move the origin and trim exactly at the requested dimensions.
    Never scale, stretch or rasterize the page to compensate for this rounding.
    """
    from pypdf import PdfReader, PdfWriter, Transformation
    from pypdf.generic import RectangleObject

    width, height = size['w'], size['h']
    require(all(26 <= n <= 1000 for n in (width, height)), 'PDF 页面尺寸无效。')
    with closing(context.new_page()) as page:
        page.set_content("""<!doctype html>
          <meta charset="utf-8">
          <meta http-equiv="Content-Security-Policy"
                content="default-src 'none';img-src data:;style-src 'unsafe-inline'">
          <style>html,body{margin:0;padding:0}svg{position:absolute;top:0;left:0;display:block}
          @page{margin:0}</style><input type="file" hidden>""")
        page.set_input_files('input', svg)
        page.evaluate("""async timeout => {
            const data = await document.querySelector('input').files[0].text();
            const root = new DOMParser().parseFromString(data,'image/svg+xml').documentElement;
            if (root.localName !== 'svg') throw new Error('invalid SVG');
            const node = document.importNode(root, true);
            const pending = [...node.querySelectorAll('image')].map(img =>
                new Promise((ok, fail) => {
                    if (!img.href.baseVal.startsWith('data:image/png;base64,')) return fail();
                    img.onload = ok;
                    img.onerror = fail;
                }));
            document.body.replaceChildren(node);
            await Promise.race([
                Promise.all([...pending, document.fonts.ready]),
                new Promise((_, fail) => setTimeout(fail, timeout))
            ]);
        }""", timeout * 1000)
        raw = page.pdf(width=f'{width+2}mm', height=f'{height+2}mm',
                       print_background=True, display_header_footer=False)
    doc = PdfReader(BytesIO(raw))
    require(len(doc.pages) == 1, 'PDF 意外分页，请核对尺寸。')
    sheet = doc.pages[0]
    w, h = width * 72 / 25.4, height * 72 / 25.4
    excess = float(sheet.mediabox.height) - h
    require(0 < excess < 10 and 0 < float(sheet.mediabox.width)-w < 10, '打印纸张尺寸不匹配。')
    sheet.add_transformation(Transformation().translate(0, -excess))
    sheet.mediabox = sheet.cropbox = RectangleObject((0, 0, w, h))
    writer = PdfWriter()
    writer.add_page(sheet)
    with destination.open('xb') as stream:
        writer.write(stream)


def check_quality(proof, minimum, limits):
    stats = proof['summary']
    require(not stats['missing'] and not stats['layoutIssues'] and stats['placed'] > 0,
            '工程缺图或排版冲突，请先在工作台检查。')
    bad = [p['id'] for p in proof['panels'] if p['dpi'] < minimum]
    require(not bad, f"面板 {','.join(bad)} 的有效 DPI 未达标，最低 {stats['minDpi']:.2f}。")
    if limits:
        group = proof.get('alignment', {})
        require(group.get('count') == stats['placed'] and stats['placed'] >= 2,
                '无法比较，请至少有两张图，且每张可见图均已标定并选择完整显示。')
        for field, maximum in limits.items():
            value = group['delta'+field.title()+'Mm']
            require(value is not None, '缺少参考字高，请在工作台逐图测量。')
            require(value <= maximum + 1e-9, f'{DELTA[field]} {value:.6g} mm 超过 {maximum:g} mm。')
    return stats


def process(browser, html, kind, files, recipe, args, folder):
    # Browser instances are reused. Every job has independent history, DOM,
    # browser storage, download cleanup and an offline network context.
    with browser.new_context(offline=True, service_workers='block') as context:
        context.set_default_timeout(args.timeout * 1000)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda _: errors.append(True))
        page.set_content(html)
        page.click('#tabCollage')
        target = {'project': '#mcLoadFile', 'office': '#mcOfficeFile', 'images': '#mcFiles'}[kind]
        page.set_input_files(target, files)
        wait_ui(page, '导入失败，请核对文件格式、工程版本及图片数量或大小。')
        if kind != 'project':
            page.click('#mcArrange')
            wait_ui(page, '无法为本组图片排版。')
        if recipe:
            # A larger template could publish private candidates. A smaller
            # one could silently omit figures. Reject both in unattended runs.
            visible = page.locator('#mcView g[data-panel]').count()
            if kind == 'project':
                # Changing geometry alone can uncover previously cropped pixels.
                project = json.loads(files[0].read_text(encoding='utf-8-sig'))
                require(not any(s['fit'] == 'cover' for s in project['plan']['slots'][:visible]),
                        '原工程有裁剪面板，请先在工作台手动套用模板并核对可见范围。')
                del project
            page.set_input_files('#mcRecipeFile', recipe)
            wait_ui(page, '版式模板无效，请选用工作台导出的纯模板。')
            require(page.locator('#mcView g[data-panel]').count() == visible,
                    '模板面板数与可见面板数不符，请核对候选区和图片数量。')
        if args.dpi:
            page.select_option('#mcDpi', str(args.dpi))
            wait_ui(page, '无法设置输出 DPI。')
        page.click('#mcProof > summary')
        download(page, 'SaveProof', folder / PROOF)
        proof = json.loads((folder / PROOF).read_bytes())
        stats = check_quality(proof, args.min_dpi, args.limits)
        for ext in ('pptx', 'png', 'svg'):
            if ext in args.formats or (ext == 'svg' and 'pdf' in args.formats):
                download(page, ext.capitalize(), folder / ('Figure.'+ext))
        require(not errors, '工作台发生脚本错误。')
        page.close()
        if 'pdf' in args.formats:
            svg = folder / 'Figure.svg'
            print_pdf(context, svg, folder / 'Figure.pdf', proof['pageMm'], args.timeout)
            if 'svg' not in args.formats:
                svg.unlink()
    return stats


def index_jobs(folder):
    # Scan the output directory once, even for hundreds of input jobs.
    index = {}
    for path in folder.iterdir():
        match = re.fullmatch(r'job-([a-f0-9]{16})-[a-f0-9]{16}', path.name)
        if match:
            index.setdefault(match[1], []).append(path)
    return index


def lookup(candidates, fingerprint, names):
    for candidate in candidates:
        try:
            if not candidate.is_dir() or candidate.is_symlink():
                continue
            children = list(candidate.iterdir())
            if any(p.is_symlink() or not p.is_file() for p in children):
                continue
            entries = {p.name for p in children}
            if entries != names | {MANIFEST} or (candidate / MANIFEST).stat().st_size > 8192:
                continue
            meta = json.loads((candidate / MANIFEST).read_bytes())
            if (not isinstance(meta, dict) or meta.get('format') != 'OFC-job-1' or meta['key'] != fingerprint
                    or not isinstance(meta['sha256'], dict) or set(meta['sha256']) != names):
                continue
            if all(meta['sha256'][n] == digest(candidate / n)[0] for n in names):
                return candidate
        except (OSError, KeyError, ValueError, TypeError):
            continue
    return None


def save_json(path, obj):
    with path.open('x', encoding='utf-8') as output:
        json.dump(obj, output, indent=2, ensure_ascii=False)


def execute(browser, html, recipe, args, key, source, index):
    root = args.output
    # Keep private snapshots in the system temp area, never under a shared
    # output directory. Only sanitized products go into the staging folder.
    with TemporaryDirectory(prefix='ofc-input-') as inputs:
        kind, files, fingerprint = snapshot(source, Path(inputs), key)
        names = {PROOF} | {'Figure.' + ext for ext in args.formats}
        if args.resume:
            match = lookup(index.get(fingerprint[:16], ()), fingerprint, names)
            if match is not None:
                return dict(status='reused', folder=match.name)
        with TemporaryDirectory(prefix='.ofc-', dir=root) as tmp:
            prepared = Path(tmp) / 'staged'
            prepared.mkdir(mode=0o700)
            stats = process(browser, html, kind, files, recipe, args, prepared)
            products = {n: digest(prepared / n)[0] for n in sorted(names)}
            save_json(prepared / MANIFEST, {'format': 'OFC-job-1', 'key': fingerprint, 'sha256': products})
            final = root / ('job-' + fingerprint[:16] + '-' + secrets.token_hex(8))
            require(not final.exists() and not final.is_symlink(), '输出目录重名，请重试。')
            # Same filesystem: other processes never observe a half-written job.
            prepared.rename(final)
            if args.resume:
                index.setdefault(fingerprint[:16], []).append(final)
        return dict(status='done', folder=final.name, minDpi=stats['minDpi'], panels=stats['placed'])


def choose_formats(text):
    if text.lower() == 'proof':
        return []
    values = set(text.lower().split(','))
    if not values.issubset(FORMATS):
        raise argparse.ArgumentTypeError('格式可用 pptx,svg,png,pdf 或单独用 proof。')
    return sorted(values)


def parse(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', nargs='+', type=Path, help='每个文件或图片目录为一个任务，按顺序处理')
    parser.add_argument('-o', '--output', type=Path, required=True, help='输出根目录')
    parser.add_argument('--html', type=Path, help='本地可信 Workbench.html')
    parser.add_argument('--recipe', type=Path, help='相同面板数的版式模板')
    parser.add_argument('--min-dpi', type=float, default=0, help='任一面板低于有效 DPI 阈值则跳过该任务')
    for field, name in DELTA.items():
        parser.add_argument('--max-'+field+'-delta', type=float, metavar='MM', help=name+'上限（毫米）')
    parser.add_argument('--dpi', type=int, choices=[96, 150, 300, 600, 1200], help='覆盖 PNG 目标 DPI')
    parser.add_argument('--formats', type=choose_formats, default=','.join(FORMATS),
                        help='逗号分隔的输出格式，始终附检查报告。只检查用 proof')
    parser.add_argument('--resume', action='store_true', help='复用已校验、输入与设置相同的成品')
    parser.add_argument('--timeout', type=int, default=60, help='单次浏览器操作的超时秒数')
    args = parser.parse_args(argv)
    args.limits = {k: value for k in DELTA if (value := getattr(args, 'max_'+k+'_delta')) is not None}
    if args.timeout < 1 or any(not math.isfinite(v) or v < 0 for v in [args.min_dpi, *args.limits.values()]):
        parser.error('检查阈值须为非负有限数，超时须为正整数。')
    if not args.html:
        parent = HERE.parent.parent
        paths = [parent / 'Workbench.html', parent / 'OriginFigureComposer' / 'Workbench.html']
        args.html = next((path for path in paths if path.is_file()), paths[0])
    return args


def main(argv=None):
    args = parse(argv)
    try:
        from playwright.sync_api import sync_playwright, Error, TimeoutError
        pdf_version = version('pypdf') if 'pdf' in args.formats else None
    except ImportError:
        print('缺少依赖。请安装 playwright 和 pypdf，并安装 Chromium。', file=sys.stderr)
        return 2
    try:
        html = args.html.read_text(encoding='utf-8')
        args.output.mkdir(mode=0o700, parents=True, exist_ok=True)
        key = dict(html=hashlib.sha256(html.encode()).hexdigest(), runner=digest(HERE)[0],
                   formats=args.formats, dpi=args.dpi, minimum=args.min_dpi, pdf=pdf_version,
                   os=platform.platform(), playwright=version('playwright'), limits=args.limits)
        existing = index_jobs(args.output) if args.resume else {}
        with TemporaryDirectory(prefix='ofc-recipe-') as tmp, sync_playwright() as pw:
            recipe = None
            if args.recipe:
                require(args.recipe.is_file() and not args.recipe.is_symlink(), '请指定有效的本地版式模板。')
                recipe = Path(tmp) / 'recipe.json'
                with recipe.open('xb') as dest:
                    key['recipe'] = digest(args.recipe, copy_to=dest, limit=32768)[0]
            executable = os.getenv('OFC_CHROMIUM') or shutil.which('chromium')
            browser = pw.chromium.launch(executable_path=executable)
            key['browser'] = browser.version
            rows = []
            interrupted = False
            report = 'run-' + secrets.token_hex(10) + '.json'
            try:
                for index, source in enumerate(args.inputs, 1):
                    start = monotonic()
                    print(f'[{index}/{len(args.inputs)}] ', end='', flush=True)
                    if source.suffix.lower() in OFFICE:
                        print('Office 可能含隐藏图片或已裁掉的内容，分享前请复核。', end='', flush=True)
                    try:
                        # Do not retry a crashing input. Recover the shared browser
                        # at the next job boundary and refresh the cache identity.
                        if not browser.is_connected():
                            browser = pw.chromium.launch(executable_path=executable)
                            key['browser'] = browser.version
                        result = execute(browser, html, recipe, args, key, source, existing)
                    except JobError as exc:
                        result = dict(status='failed', error=str(exc))
                    except TimeoutError:
                        result = dict(status='failed', error='浏览器操作超时，请检查文件或增加 --timeout。')
                    except OSError:
                        result = dict(status='failed', error='文件读写失败，请核对磁盘空间、路径和权限。')
                    except Exception as exc:
                        # Playwright exceptions and input errors can contain raw material.
                        result = dict(status='failed', error='处理失败，请核对工作台版本和输入。'+type(exc).__name__)
                    elapsed = round(monotonic() - start, 3)
                    rows.append(dict(index=index, seconds=elapsed, **result))
                    print(result['status'], result.get('folder') or result['error'], f'({elapsed}s)', flush=True)
            except KeyboardInterrupt:
                interrupted = True
            finally:
                save_json(args.output / report, dict(format='OFC-run-1', interrupted=interrupted, jobs=rows))
                print('处理记录', report)
                if browser.is_connected():
                    browser.close()
            return 130 if interrupted else int(any(r['status'] == 'failed' for r in rows))
    except (Error, OSError, JobError, UnicodeError):
        print('启动或保存报告失败，请核对离线工作台、模板、输出权限和 Chromium。', file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
