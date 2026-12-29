"""Export named graph pages to an offline collage. Run in Origin's embedded Python.

Only the graph names, page size and grid shape come from the layout. Overhangs
describe axis frames, not the full graph pages returned by save_fig.
"""
import base64
import json
import math
from pathlib import Path
import re
import string
import struct
import sys
import tempfile
import zlib


MAX_LAYOUT_BYTES = 100000
MAX_BYTES = 32 * 1024 ** 2
MAX_PIXELS = 32000000
TOTAL_PIXELS = 96000000
MAX_EDGE = 16384
DPI = 300


def _unique(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("方案含重复字段。")
    return result


def _invalid_constant(value):
    raise ValueError("方案含无效数值。")


def _layout(path):
    if path.suffix.lower() != ".json" or ":" in path.name or not path.is_file():
        raise ValueError("请选择工作台保存的 layout.json。")
    with path.open("rb") as stream:
        raw = stream.read(MAX_LAYOUT_BYTES + 1)
    if len(raw) > MAX_LAYOUT_BYTES:
        raise ValueError("方案超过 100000 字节。")
    doc = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique,
                     parse_constant=_invalid_constant)
    if not isinstance(doc, dict) or doc.get("format") != "OFC-plan-1" or not isinstance(doc.get("plan"), dict):
        raise ValueError("请打开 Origin 组图模式中保存的 layout.json。")
    plan = doc["plan"]
    rows, cols = plan.get("rows"), plan.get("cols")
    panels = plan.get("panels")
    if (not all(type(n) is int and 1 <= n <= 8 for n in (rows, cols))
            or not isinstance(panels, list) or len(panels) != rows * cols or len(panels) > 26):
        raise ValueError("需要 1 至 8 行、1 至 8 列的满格方案，最多 26 张图。")
    width, height = plan.get("width"), plan.get("height")
    if not all(type(n) in (int, float) and 26 <= n <= 1000 for n in (width, height)):
        raise ValueError("拼图页面宽高须在 26 至 1000 mm 之间。")
    names = [p.get("id") if isinstance(p, dict) else None for p in panels]
    if not all(isinstance(s, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9]{0,12}", s) for s in names):
        raise ValueError("图窗短名应以英文字母开头，共 1 至 13 个英文字母或数字。")
    if len(set(name.lower() for name in names)) != len(names):
        raise ValueError("图窗短名重复，大小写不区分。")

    # The same spacing goes around the page and between adjacent cells.
    gap = math.floor(10 * min(4, width / (2 * (cols + 1)), height / (2 * (rows + 1)))) / 10
    cell_w = (width - gap * (cols + 1)) / cols
    cell_h = (height - gap * (rows + 1)) / rows
    labels = "lower" if cell_w >= 10 and cell_h >= 6 else "none"
    pattern = "/".join(string.ascii_uppercase[i:i + cols] for i in range(0, len(names), cols))
    collage = dict(width=width, height=height, gap=gap, margin=gap, pattern=pattern,
                   labels=labels, pt=9, theme="light", dpi=DPI, slots=[])
    # Actual aspect ratios are unknown before export. Cap the request for
    # very large pages and enforce hard limits again on the returned images.
    budget = math.isqrt(min(MAX_PIXELS, TOTAL_PIXELS // len(names)))
    requested = min(budget, max(64, math.ceil(cell_w * DPI / 25.4)))
    return names, collage, requested


def _png_pixels(data):
    """Check framing, CRC and dimensions without allocating decoded pixels."""
    if len(data) < 33 or data[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
        raise ValueError("Origin 未生成有效 PNG。")
    w, h, bits, color, compression, filtering, interlace = struct.unpack_from(">2I5B", data, 16)
    if min(w, h) == 0 or max(w, h) > MAX_EDGE or w * h > MAX_PIXELS:
        raise ValueError("单张图尺寸无效或超过 3200 万像素、单边 16384 像素。")
    depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
    if bits not in depths.get(color, ()) or compression or filtering or interlace > 1:
        raise ValueError("PNG 格式不受支持。")
    view = memoryview(data)
    pos, has_pixels = 8, False
    while pos + 12 <= len(data):
        size, tag = struct.unpack_from(">I4s", data, pos)
        end = pos + 8 + size
        if end + 4 > len(data) or zlib.crc32(view[pos + 4:end]) != struct.unpack_from(">I", data, end)[0]:
            break
        if (pos != 8 and tag == b"IHDR") or tag in (b"acTL", b"fcTL", b"fdAT"):
            break
        if tag == b"IDAT" and size:
            has_pixels = True
        if tag == b"IEND":
            if has_pixels and not size and end + 4 == len(data):
                return w * h
            break
        pos = end + 4
    raise ValueError("PNG 不完整、校验失败或包含动画。")


def _save_new(directory, collage):
    for i in range(1, 1001):
        target = directory / ("origin-collage.json" if i == 1 else f"origin-collage-{i}.json")
        try:
            stream = target.open("x", encoding="utf-8")
        except FileExistsError:
            continue
        try:
            with stream:
                json.dump({"format": "OFC-collage-1", "plan": collage}, stream, separators=(",", ":"))
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        return target
    raise FileExistsError("输出目录已有过多同名文件。")


def _check_name(page, name):
    if page is None or getattr(page, "name", None) != name:
        raise ValueError(f"未找到精确匹配的图窗 {name}，请核对工程及短名大小写。")


def export_project(op, layout_path):
    """Read an OFC-plan-1 file, export all pages and return a new collage Path."""
    path = Path(layout_path).absolute()
    names, collage, requested = _layout(path)
    pages = []
    for name in names:
        page = op.find_graph(name)
        _check_name(page, name)
        pages.append((name, page))

    remaining, pixels = MAX_BYTES, 0
    with tempfile.TemporaryDirectory(prefix="ofc_") as tmp:
        for index, (name, page) in enumerate(pages):
            _check_name(page, name)
            # Neither the JSON nor the graph name controls a filesystem path.
            target = Path(tmp).absolute() / f"panel{index + 1}.png"
            saved = page.save_fig(str(target), type="png", replace=False, width=requested)
            _check_name(page, name)
            if not saved or Path(saved) != target or target.is_symlink() or not target.is_file():
                raise ValueError(f"图窗 {name} 导出失败或路径不符。")
            with target.open("rb") as stream:
                raw = stream.read(remaining + 1)
            remaining -= len(raw)
            if remaining < 0:
                raise ValueError("图片总大小超过 32 MiB，请拆分方案。")
            pixels += _png_pixels(raw)
            if pixels > TOTAL_PIXELS:
                raise ValueError("图片总量超过 9600 万像素，请拆分方案。")
            photo = {"name": name + ".png",
                     "src": "data:image/png;base64," + base64.b64encode(raw).decode("ascii")}
            collage["slots"].append(dict(photo=photo, fit="contain", x=50, y=50, caption=""))
    for name, page in pages:
        _check_name(page, name)
    return _save_new(path.parent, collage)


def _open_workbench(op, collage):
    import webbrowser
    folder = Path(op.path("u"))
    page = folder / "OriginFigureComposer" / "Workbench.html"
    if not folder.is_absolute() or not page.is_file():
        raise FileNotFoundError("请把完整的 OriginFigureComposer 文件夹放入 Origin 用户文件目录。")
    # Only the fixed, locally installed page can be opened. Never pass a
    # project file, graph name or data as part of the URL.
    if not webbrowser.open(page.as_uri() + ("#collage" if collage else ""), new=2):
        raise OSError("无法打开默认浏览器，请手动打开 Workbench.html。")


def main(action="capture"):
    # Importing originpro externally can start an Origin automation session.
    try:
        import PyOrigin  # noqa: F401
        import originpro as op
    except Exception as exc:
        print("请在已打开测试工程的 Origin 内嵌 Python 中运行，需安装 originpro。", exc)
        return
    try:
        if action in ("workbench", "collage"):
            _open_workbench(op, action == "collage")
            return
        if action != "capture":
            raise ValueError("未知工具栏命令。")
        layout = op.file_dialog("*.json", "选择 Origin 组图方案 layout.json")
        if not layout:
            print("已取消取图。")
            return
        result = export_project(op, layout)
    except Exception as exc:
        print("操作失败。", exc)
        message = "操作失败，请在 Python 控制台查看详细信息。"
    else:
        print("已生成拼图方案。", result)
        message = f"已在原方案目录生成 {result.name}，请用工作台的“打开拼图”载入。"
    try:
        op.messagebox(message)
    except Exception:
        print(message)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "capture")
