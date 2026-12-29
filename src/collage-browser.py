"""Offline end-to-end collage tests. Set OFC_RESULTS to retain sample exports."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import posixpath
import shutil
import struct
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED
import zlib

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parent.parent
SIZE = (180, 120)
DPI = 300
PNG = b'\x89PNG\r\n\x1a\n'
CAPTION = '对照 <A> & B'
SPARE_CAPTION = 'NOT_FOR_EXPORT'
SOURCE_NAMES = ('sample-0.png', 'sample-1.png', 'sample-2.png', 'spare-private.png')
NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'svg': 'http://www.w3.org/2000/svg',
}
OFFICE = {
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}


def png_swatch(rgb, width, height):
    """Generate an 8-bit, RGB, non-interlaced PNG with no external fixtures."""
    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data
                + struct.pack('>I', zlib.crc32(tag + data)))

    header = struct.pack('>2I5B', width, height, 8, 2, 0, 0, 0)
    pixels = (b'\x00' + bytes(rgb) * width) * height
    return PNG + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b'')


SWATCHES = [png_swatch((210, 58, 58), 96, 76),
            png_swatch((35, 169, 90), 76, 96),
            png_swatch((45, 92, 218), 80, 80)]


def check_png(data):
    assert data.startswith(PNG)
    pos = len(PNG)
    tags, density, pixels = [], [], []
    while pos < len(data):
        size, tag = struct.unpack_from('>I4s', data, pos)
        payload = data[pos + 8:pos + 8 + size]
        checksum, = struct.unpack_from('>I', data, pos + 8 + size)
        assert checksum == zlib.crc32(tag + payload), tag
        tags.append(tag)
        if tag == b'IHDR':
            dims = struct.unpack_from('>2I', payload)
            assert dims == tuple(round(mm * DPI / 25.4) for mm in SIZE), dims
        if tag == b'pHYs':
            density.append(struct.unpack('>2IB', payload))
        if tag == b'IDAT':
            pixels.append(payload)
        pos += 12 + size
    assert tags[0] == b'IHDR' and tags[-1] == b'IEND'
    assert tags.index(b'pHYs') < tags.index(b'IDAT')
    ppm = round(DPI / 0.0254)
    assert density == [(ppm, ppm, 1)], density
    assert zlib.decompress(b''.join(pixels))


def check_svg(data, dimensions=SIZE):
    root = ET.fromstring(data)
    assert root.tag == '{' + NS['svg'] + '}svg'
    for attr, mm in zip(('width', 'height'), dimensions):
        value = root.attrib[attr]
        assert value.endswith('mm') and float(value[:-2]) == mm, value
    images = root.findall('.//svg:image', NS)
    assert len(images) == 3, len(images)
    contents = []
    for image in images:
        url = image.attrib['{http://www.w3.org/1999/xlink}href']
        prefix, payload = url.split(',', 1)
        assert prefix.startswith('data:image/') and prefix.endswith(';base64')
        contents.append(base64.b64decode(payload, validate=True))
    assert len(set(contents)) == 3
    return contents


def check_slides(data, dimensions=SIZE, *, caption=None):
    """Pictures must have distinct internal media targets and editable labels."""
    with ZipFile(BytesIO(data)) as package:
        assert package.testzip() is None
        for name in package.namelist():
            payload = package.read(name)
            for forbidden in (*SOURCE_NAMES, SPARE_CAPTION):
                assert forbidden not in name and forbidden.encode() not in payload, (name, forbidden)
            if name.endswith(('.xml', '.rels')):
                ET.fromstring(payload)
        presentation = ET.fromstring(package.read('ppt/presentation.xml'))
        assert len(presentation.findall('.//p:sldId', NS)) == 1
        size = presentation.find('p:sldSz', NS)
        actual = tuple(int(size.attrib[k]) for k in ('cx', 'cy'))
        expected = tuple(round(x * 36000) for x in dimensions)
        assert actual == expected, (actual, expected)
        slide = ET.fromstring(package.read('ppt/slides/slide1.xml'))
        pictures = slide.findall('.//p:pic', NS)
        assert len(pictures) == 3
        rels = ET.fromstring(package.read('ppt/slides/_rels/slide1.xml.rels'))
        targets = {r.attrib['Id']: r.attrib['Target'] for r in rels
                   if r.attrib['Type'].endswith('/image') and r.get('TargetMode') != 'External'}
        paths = []
        for pic in pictures:
            rel = pic.find('.//a:blip', NS).attrib['{' + NS['r'] + '}embed']
            path = posixpath.normpath(posixpath.join('ppt/slides', targets[rel])).lstrip('/')
            paths.append(path)
        # Include orphaned assets in this check. A cropped or spare image must
        # not survive in an unused ZIP member alongside the visible shapes.
        media = [p for p in package.namelist() if p.startswith('ppt/media/') and not p.endswith('/')]
        assert sorted(paths) == sorted(media), (paths, media)
        contents = [package.read(path) for path in paths]
        assert len(set(contents)) == 3
        text = [''.join(node.text or '' for node in box.findall('.//a:t', NS)).strip()
                for box in slide.findall('.//p:sp/p:txBody', NS)]
        for label in ('(a)', '(b)', '(c)'):
            assert label in text, text
        if caption is not None:
            assert text.count(caption) == 1, text
        return contents


def file_payload(name, mime, data):
    return {'name': name, 'mimeType': mime, 'buffer': data}


def download(page, control):
    with page.expect_download(timeout=20000) as dl:
        page.click('#' + control)
    return dl.value.path().read_bytes()


def ready(page):
    expect(page.locator('#mcView g[data-panel]')).to_have_count(3)
    for index in range(3):
        expect(page.locator(f'#mcView g[data-panel="{index}"] image')).to_have_count(1)
    expect(page.locator('#mcPptx')).to_be_enabled()


def exercise(page):
    expect(page.locator('#mcPickTemplates button')).to_have_count(20)
    page.set_input_files('#mcFiles', [file_payload(SOURCE_NAMES[i], 'image/png', img)
                                      for i, img in enumerate(SWATCHES)])
    ready(page)
    pptx = download(page, 'mcPptx')
    svg = download(page, 'mcSvg')
    png = download(page, 'mcPng')
    check_slides(pptx)
    check_png(png)
    images = check_svg(svg)
    folder = os.environ.get('OFC_RESULTS')
    if folder:
        dest = Path(folder)
        dest.mkdir(parents=True, exist_ok=True)
        for suffix, data in [('pptx', pptx), ('svg', svg), ('png', png)]:
            (dest / ('collage-demo.' + suffix)).write_bytes(data)

    page.click('#mcCustom summary')
    page.fill('#mcPattern', 'AA/BC')
    page.click('#mcUsePattern')
    ready(page)
    before = download(page, 'mcSvg')
    page.locator('#mcView g[data-panel="0"]').click()
    page.select_option('#mcFit', 'cover')
    page.fill('#mcCaption', CAPTION)
    page.press('#mcCaption', 'Tab')
    captioned = download(page, 'mcSvg')
    assert CAPTION in ''.join(ET.fromstring(captioned).itertext())
    cropped = check_svg(captioned)
    assert cropped[0] != images[0]
    assert struct.unpack_from('>2I', cropped[0], 16)[1] < 76
    assert cropped[1:] == images[1:]
    saved = download(page, 'mcSave')
    page.click('#mcUndo')
    assert CAPTION not in ''.join(ET.fromstring(download(page, 'mcSvg')).itertext())
    assert before != captioned
    page.set_viewport_size({'width': 360, 'height': 800})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), '360 px viewport overflow'
    return pptx, saved, cropped


def regression(page, cropped):
    """Exercise sharing and error recovery on a reopened, edited project."""
    # Add a fourth image, caption it and switch back to the three-panel layout.
    # Its title survives in the saved local project, but not in shared exports.
    spare = png_swatch((231, 202, 30), 70, 46)
    page.set_input_files('#mcFiles', file_payload(SOURCE_NAMES[-1], 'image/png', spare))
    expect(page.locator('#mcView g[data-panel] image')).to_have_count(4)
    page.locator('#mcView g[data-panel="3"]').click()
    page.fill('#mcCaption', SPARE_CAPTION)
    page.press('#mcCaption', 'Tab')
    page.locator('#mcPickTemplates button[data-pattern="AA/BC"]').click()
    ready(page)
    expect(page.locator('#mcTray .spare')).to_have_count(1)
    original = json.loads(download(page, 'mcSave'))
    assert original['plan']['slots'][3]['caption'] == SPARE_CAPTION
    assert original['plan']['slots'][3]['photo']['name'] == SOURCE_NAMES[-1]

    for dimensions in (SIZE, (338.67, 190.5), (254, 190.5)):
        page.select_option('#mcSize', 'x'.join(map(str, dimensions)))
        svg = download(page, 'mcSvg')
        assert SPARE_CAPTION.encode() not in svg
        visible = check_svg(svg, dimensions)
        if dimensions == SIZE:
            assert visible == cropped
        slide = download(page, 'mcPptx')
        assert check_slides(slide, dimensions, caption=CAPTION) == visible

    return original


def error_recovery(page, original, cropped):
    # Reopen in a new browser context to test independent project hydration
    # and keep each workflow below Chromium's rapid-download throttle.
    page.set_input_files('#mcLoadFile', file_payload('recovered.json', 'application/json',
                                                     json.dumps(original).encode()))
    ready(page)
    expect(page.locator('#mcTray .spare')).to_have_count(1)
    # The first fixture fails parsing, the second fails late after reading
    # valid photos, and the third is a valid PNG over the single-edge limit.
    late = json.loads(json.dumps(original))
    late['plan']['slots'][-1]['fit'] = 'bad-fit'
    failures = [
        ('#mcLoadFile', file_payload('broken.json', 'application/json', b'{')),
        ('#mcLoadFile', file_payload('late.json', 'application/json', json.dumps(late).encode())),
        ('#mcFiles', file_payload('too-wide.png', 'image/png', png_swatch((4, 5, 6), 16385, 1))),
    ]
    for control, bad_file in failures:
        page.set_input_files(control, bad_file)
        expect(page.locator('#mcStatus.problem')).to_be_visible()
        ready(page)
        assert json.loads(download(page, 'mcSave')) == original
        assert check_svg(download(page, 'mcSvg')) == cropped

    # Extra imports must not silently make an excluded picture public.
    page.set_input_files('#mcFiles', file_payload('added.png', 'image/png', SWATCHES[0]))
    expect(page.locator('#mcTray .spare')).to_have_count(2)
    ready(page)
    assert check_svg(download(page, 'mcSvg')) == cropped
    page.click('#mcArrange')
    expect(page.locator('#mcView g[data-panel] image')).to_have_count(5)
    expect(page.locator('#mcTray .spare')).to_have_count(0)
    page.click('#mcUndo')
    ready(page)
    expect(page.locator('#mcTray .spare')).to_have_count(2)
    page.click('#tabOrigin')
    page.click('#tabCollage')
    assert check_svg(download(page, 'mcSvg')) == cropped


def media_fixture(prefix):
    """A media-only ZIP fixture tests the Office image extractor, not Office rendering."""
    data = BytesIO()
    with ZipFile(data, 'w', ZIP_DEFLATED) as package:
        for i, image in enumerate(SWATCHES, 1):
            package.writestr(f'{prefix}/media/image{i}.png', image)
        package.writestr('docProps/thumbnail.png', png_swatch((0, 0, 0), 8, 8))
    return data.getvalue()


def run():
    html = (ROOT / 'Workbench.html').read_text(encoding='utf-8')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('OFC_CHROMIUM') or shutil.which('chromium'))
        errors = []

        def open_page():
            p = browser.new_page(viewport={'width': 1440, 'height': 1024})
            p.set_default_timeout(8000)
            p.on('pageerror', lambda err: errors.append(str(err)))
            p.context.set_offline(True)
            p.set_content(html)
            p.click('#tabCollage')
            return p

        page = open_page()
        slides, saved, images = exercise(page)
        page.close()
        page = open_page()
        page.set_input_files('#mcLoadFile', file_payload('collage.json', 'application/json', saved))
        ready(page)
        restored = download(page, 'mcSvg')
        assert check_svg(restored) == images
        assert CAPTION in ''.join(ET.fromstring(restored).itertext())
        original = regression(page, images)
        page.close()
        page = open_page()
        error_recovery(page, original, images)
        page.close()
        for suffix, data in [('pptx', slides), ('docx', media_fixture('word')),
                             ('xlsx', media_fixture('xl'))]:
            page = open_page()
            control = '#mcOfficeFile' if suffix == 'xlsx' else '#mcFiles'
            page.set_input_files(control, file_payload('sample.' + suffix, OFFICE[suffix], data))
            ready(page)
            check_svg(download(page, 'mcSvg'))
            page.close()
        assert not errors, errors
        browser.close()
        print('Passed collage imports, exports, 16:9 and 4:3 slides, crop privacy, restore and error recovery.')


if __name__ == '__main__':
    run()
