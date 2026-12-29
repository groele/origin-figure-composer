"""Offline end-to-end test. All images and documents are generated in a temp directory."""
from base64 import b64encode
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch
from zipfile import ZipFile, ZIP_DEFLATED

import fitz
from PIL import Image

import ofc_batch as batch


def swatch(rgb):
    buf = BytesIO()
    Image.new('RGB', (560, 360), rgb).save(buf, format='PNG')
    return buf.getvalue()


RED, BLUE, GREEN = (189, 50, 40), (34, 100, 175), (38, 156, 95)
SECRET = 'private-placebo'
DEFAULT = dict(width=159.4, height=101.1, margin=5, gap=3, pattern='AB',
               labels='lower', pt=9, theme='light', dpi=150)
STYLE = dict(fit='contain', x=50, y=50)


def fixture(folder, calibrated):
    slots = []
    for color, caption in zip((RED, BLUE, GREEN), ('量测 <A>', 'Case & B', SECRET)):
        photo = dict(name=SECRET+'.png', src='data:image/png;base64,'+b64encode(swatch(color)).decode())
        slot = dict(**STYLE, caption=caption, photo=photo)
        if calibrated:
            slot['axis'] = dict(x=60, y=20, w=480, h=300, textPx=15)
        slots.append(slot)
    plan = dict(**DEFAULT, slots=slots)
    if calibrated:
        plan['axisMode'] = 'width'
    path = folder / (SECRET+str(calibrated)+'.json')
    batch.save_json(path, dict(format='OFC-collage-'+('2' if calibrated else '1'), plan=plan))
    return path


def run(out, args, statuses):
    before = set(out.glob('run-*.json'))
    status = batch.main(['-o', str(out), *map(str, args)])
    assert status == int('failed' in statuses), status
    report, = set(out.glob('run-*.json')) - before
    rows = json.loads(report.read_bytes())['jobs']
    assert [r['status'] for r in rows] == statuses, rows
    assert [r['index'] for r in rows] == list(range(1, len(rows)+1))
    assert not list(out.glob('.ofc-*'))
    assert SECRET not in report.read_text(encoding='utf-8')
    return rows


def validate(folder, calibrated, captioned):
    manifest = json.loads((folder / batch.MANIFEST).read_bytes())
    assert set(manifest['sha256']) == {batch.PROOF, *('Figure.'+ext for ext in batch.FORMATS)}
    for name, hexdigest in manifest['sha256'].items():
        assert batch.digest(folder / name)[0] == hexdigest
        assert SECRET.encode() not in (folder / name).read_bytes()
    proof = json.loads((folder / batch.PROOF).read_bytes())
    assert proof['summary']['total'] == 2
    assert proof.get('alignment', {}).get('active', False) == calibrated
    with ZipFile(folder / 'Figure.pptx') as deck:
        assert not deck.testzip()
        assert SECRET.encode() not in deck.read('ppt/slides/slide1.xml')
    with Image.open(folder / 'Figure.png') as image:
        assert image.size == tuple(proof['targetPx'].values())
    with fitz.open(folder / 'Figure.pdf') as pdf:
        assert len(pdf) == 1
        page = pdf[0]
        for value, mm in zip((page.rect.width, page.rect.height), proof['pageMm'].values()):
            assert abs(value / 72 * 25.4 - mm) < .001
        words = page.get_text()
        assert '(a)' in words and '(b)' in words and SECRET not in words
        if captioned:
            assert '量测' in words and 'Case & B' in words, words
        info = page.get_image_info()
        assert len(info) == 2
        rendered = page.get_pixmap()
        for pic, panel, rgb in zip(info, proof['panels'], (RED, BLUE)):
            x, y, right, bottom = pic['bbox']
            for num, mm in zip((x, y, right-x, bottom-y), panel['imageMm'].values()):
                assert abs(num / 72 * 25.4 - mm) < .01, (num, mm)
            actual = rendered.pixel(int((x+right)/2), int((y+bottom)/2))
            assert max(abs(a-b) for a, b in zip(actual, rgb)) < 4, actual


def check_restart(folder):
    # No external processes: simulate a browser that disconnects during job 1.
    first, second = Mock(version='one'), Mock(version='two')
    first.is_connected.return_value = second.is_connected.return_value = True
    observed = []

    def simulate(browser, html, recipe, args, key, source, index):
        observed.append((browser, key['browser']))
        if browser is first:
            first.is_connected.return_value = False
            raise batch.JobError('模拟浏览器断开。')
        return dict(status='done', folder='simulated')

    with patch('playwright.sync_api.sync_playwright') as pw, patch.object(batch, 'execute', simulate):
        launch = pw.return_value.__enter__.return_value.chromium.launch
        launch.side_effect = [first, second]
        run(folder, ['one.json', 'two.json', 'three.json'], ['failed', 'done', 'done'])
    assert launch.call_count == 2
    assert observed == [(first, 'one'), (second, 'two'), (second, 'two')]
    first.close.assert_not_called()
    second.close.assert_called_once()


def test(folder):
    check_restart(folder / 'disconnect')
    out = folder / 'results'
    v1, v2 = fixture(folder, False), fixture(folder, True)
    invalid = folder / 'bad.json'
    invalid.write_text('{', encoding='utf-8')
    pictures = folder / '实测 A'
    pictures.mkdir()
    (pictures / 'panel10.png').write_bytes(swatch(BLUE))
    (pictures / 'panel2.png').write_bytes(swatch(RED))
    (pictures / '.ignored.png').write_bytes(swatch(GREEN))
    office = folder / 'third party.pptx'
    with ZipFile(office, 'w', compression=ZIP_DEFLATED) as deck:
        deck.writestr('ppt/media/image1.png', swatch(RED))
        deck.writestr('ppt/media/image2.png', swatch(BLUE))
    rows = run(out, [v2, invalid, v1, pictures, office, v2, '--resume'],
               ['done', 'failed', 'done', 'done', 'done', 'reused'])
    assert rows[0]['folder'] == rows[5]['folder']
    for i in (0, 2, 3, 4):
        validate(out / rows[i]['folder'], i == 0, i in (0, 2))

    # Any missing or modified output invalidates a hit. Never write over it.
    old = out / rows[0]['folder'] / 'Figure.pdf'
    old.write_bytes(b'existing file')
    result, = run(out, [v2, '--resume'], ['done'])
    assert old.read_bytes() == b'existing file' and result['folder'] != rows[0]['folder']
    template = folder / 'recipe.json'
    plan = dict(DEFAULT, width=85, height=115, slots=[STYLE, STYLE])
    batch.save_json(template, dict(format='OFC-recipe-1', plan=plan))
    cropped = json.loads(v1.read_bytes())
    cropped['plan']['slots'][0]['fit'] = 'cover'
    path = folder / 'cropped.json'
    batch.save_json(path, cropped)
    saved = run(out, [v1, path, pictures / 'panel2.png', '--recipe', template,
                      '--dpi', 600, '--formats', 'pdf'], ['done', 'failed', 'failed'])
    task = out / saved[0]['folder']
    assert not (task / 'Figure.svg').exists()
    proof = json.loads((task / batch.PROOF).read_bytes())
    assert proof['pageMm'] == dict(w=85, h=115) and proof['targetDpi'] == 600
    count = len(list(out.glob('job-*')))
    low, = run(out, [v2, '--min-dpi', 1000, '--formats', 'proof'], ['failed'])
    assert 'DPI' in low['error'] and len(list(out.glob('job-*'))) == count

    unmeasured = json.loads(v2.read_bytes())
    del unmeasured['plan']['slots'][0]['axis']['textPx']
    partial = folder / 'partial.json'
    batch.save_json(partial, unmeasured)
    uneven = json.loads(v2.read_bytes())
    uneven['plan']['slots'][0]['axis']['textPx'] = 20
    mismatch = folder / 'mismatch.json'
    batch.save_json(mismatch, uneven)
    rows = run(out, [v2, v1, partial, mismatch, '--max-width-delta', 0, '--max-text-delta', .1,
                     '--max-left-delta', .001, '--formats', 'proof'], ['done', 'failed', 'failed', 'failed'])
    assert '字高差' in rows[3]['error']
    count += 1
    # Cancel during a pending export. Staging disappears, completed work survives.
    with patch.object(batch, 'process', side_effect=KeyboardInterrupt):
        assert batch.main([str(v2), '-o', str(out)]) == 130
    assert len(list(out.glob('job-*'))) == count and not list(out.glob('.ofc-*'))


if __name__ == '__main__':
    with TemporaryDirectory() as temp:
        test(Path(temp))
    print('Offline batch verified for v1/v2, directories, Office, PDF geometry and text, '
          'private candidates, templates, DPI, browser recovery, interrupted runs and cache invalidation.')
