"""Verify actual queue snapshots, reversible edits and cross-slide relationships."""
import argparse
import base64
from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
import posixpath
import runpy
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

BASE = runpy.run_path(str(Path(__file__).resolve().with_name('collage-browser.py')))
NS, download, file_payload = BASE['NS'], BASE['download'], BASE['file_payload']
PRIVATE = 'NEVER_EXPORT_PAGE_NAME'
TITLE = '第二组 <p> & 2026'


def add(page, count):
    page.click('#mcBookAdd')
    expect(page.locator('#mcBookList li')).to_have_count(count)
    expect(page.locator('#mcBookPptx')).to_be_enabled()


def capture(page):
    page.click('#mcBookJump')
    expect(page.locator('#mcBookAdd')).to_be_disabled()
    expect(page.locator('#mcBookPptx')).to_be_disabled()
    swatches = BASE['SWATCHES'] + [BASE['png_swatch']((250, 90, 10), 170, 155)]
    page.set_input_files('#mcFiles', [file_payload(name, 'image/png', img)
                                      for name, img in zip(BASE['SOURCE_NAMES'], swatches)])
    expect(page.locator('#mcView image')).to_have_count(4)
    page.click('#mcView g[data-panel="3"]')
    page.fill('#mcCaption', BASE['SPARE_CAPTION'])
    page.press('#mcCaption', 'Tab')
    page.click('#mcPickTemplates button[data-pattern="AA/BC"]')
    BASE['ready'](page)
    page.select_option('#mcSize', '338.67x190.5')
    page.click('#mcView g[data-panel="0"]')
    page.select_option('#mcFit', 'cover')
    page.fill('#mcCaption', BASE['CAPTION'])
    page.press('#mcCaption', 'Tab')
    add(page, 1)
    name = page.locator('#mcBookList input').first
    name.fill(PRIVATE)
    name.press('Tab')
    page.select_option('#mcSize', '180x120')
    page.click('#mcBookAdd')
    expect(page.locator('#mcBookMessage.problem')).to_contain_text('相同尺寸')
    expect(page.locator('#mcBookList li')).to_have_count(1)
    page.select_option('#mcSize', '338.67x190.5')
    page.select_option('#mcFit', 'contain')
    page.select_option('#mcTheme', 'dark')
    page.select_option('#mcLabels', 'number')
    page.fill('#mcCaption', TITLE)
    page.press('#mcCaption', 'Tab')
    add(page, 2)
    page.click('#mcNew')
    expect(page.locator('#mcBookAdd')).to_be_disabled()
    expect(page.locator('#mcBookPptx')).to_be_enabled()
    rows = page.locator('#mcBookList li')
    rows.last.get_by_text('上移').click()
    expect(rows.last.locator('input')).to_have_value(PRIVATE)
    rows.first.get_by_text('预览').click()
    expect(page.locator('#mcBookPreview image')).to_have_count(3)
    expect(page.locator('#mcBookPreview')).to_contain_text(TITLE)
    assert page.locator('#mcBookPreview p').count() == 0
    for width in [320, 740, 1080, 1440]:
        page.set_viewport_size({'width':width, 'height':850})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
    rows.first.get_by_text('移除').click()
    expect(rows).to_have_count(1)
    page.click('#mcBookUndo')
    expect(rows).to_have_count(2)
    page.click('#mcBookClear')
    expect(rows).to_have_count(0)
    page.click('#mcBookUndo')
    expect(rows).to_have_count(2)
    saved = download(page, 'mcBookSave')
    book = json.loads(saved)
    assert book['format'] == 'OFC-book-1' and len(book['items']) == 2
    first, second = book['items']
    assert second['name'] == PRIVATE
    for term in [*BASE['SOURCE_NAMES'], BASE['SPARE_CAPTION']]:
        assert term.encode() not in saved
    for item, caption in zip(book['items'], [TITLE, BASE['CAPTION']]):
        frames = item['page']['frames']
        assert len(frames) == 3 and frames[0]['caption'] == caption
    dims = [struct.unpack_from('>II', png(item['page']['frames'][0]), 16) for item in (first, second)]
    assert dims[0] == (96, 76) and dims[1][1] < 76, dims
    return book


def png(frame):
    return base64.b64decode(frame['src'].split(',')[1], validate=True)


def verify_pptx(data, items):
    """Check every position, rendered image, text and relationship, including orphans."""
    with ZipFile(BytesIO(data)) as deck:
        assert deck.testzip() is None
        for filename in deck.namelist():
            if filename.endswith(('.xml', '.rels')):
                ET.fromstring(deck.read(filename))
            for term in [PRIVATE, *BASE['SOURCE_NAMES'], BASE['SPARE_CAPTION']]:
                assert term.encode() not in deck.read(filename)
        pres = ET.fromstring(deck.read('ppt/presentation.xml'))
        assert len(pres.findall('.//p:sldId', NS)) == len(items)
        size = pres.find('p:sldSz', NS)
        assert tuple(int(size.get(k)) for k in ('cx','cy')) == tuple(round(n*36000) for n in (338.67,190.5))
        used = set()
        for index, item in enumerate(items, 1):
            page = item['page']
            root = ET.fromstring(deck.read(f'ppt/slides/slide{index}.xml'))
            rel = ET.fromstring(deck.read(f'ppt/slides/_rels/slide{index}.xml.rels'))
            urls = {r.get('Id'):r.get('Target') for r in rel if r.get('Type').endswith('/image')}
            pictures = root.findall('.//p:pic', NS)
            assert len(pictures) == len(page['frames'])
            for pic, f in zip(pictures, page['frames']):
                embed = pic.find('.//a:blip', NS).get('{'+NS['r']+'}embed')
                file = posixpath.normpath(posixpath.join('ppt/slides', urls[embed])).lstrip('/')
                assert deck.read(file) == png(f)
                used.add(file)
                for name, prefix, keys in [('off', '', 'xy'), ('ext', 'c', 'wh')]:
                    node = pic.find(f'.//a:xfrm/a:{name}', NS)
                    for key, axis in zip(keys, 'xy'):
                        assert abs(int(node.get(prefix+axis))/36000 - f['box'][key]) < .0001
            words = [a.text for a in root.findall('.//p:sp/p:txBody//a:t', NS)]
            assert words == [s for f in page['frames'] for s in (f['tag'],f['caption']) if s], words
        assert used == {name for name in deck.namelist() if name.startswith('ppt/media/') and not name.endswith('/')}


def verify_office(data, items):
    import fitz
    from PIL import Image

    with TemporaryDirectory(prefix='ofc-book-') as tmp:
        folder = Path(tmp).resolve()
        deck = folder / 'book.pptx'
        deck.write_bytes(data)
        user = '-env:UserInstallation=' + (folder / 'settings').as_uri()
        subprocess.run([os.getenv('OFC_SOFFICE', 'soffice'), user, '--headless', '--convert-to', 'pdf',
                        '--outdir', str(folder), str(deck)], check=True, timeout=90)
        with fitz.open(deck.with_suffix('.pdf')) as pdf:
            assert len(pdf) == len(items)
            for page, item in zip(pdf, items):
                plan = item['page']
                assert abs(page.rect.width*25.4/72 - plan['width']) < .1
                assert abs(page.rect.height*25.4/72 - plan['height']) < .1
                rendered = page.get_pixmap()
                lines = ''.join(page.get_text().split())
                for frame in plan['frames']:
                    assert ''.join(frame['caption'].split()) in lines, lines
                    assert frame['tag'] in lines, lines
                    box = frame['box']
                    x = (box['x']+box['w']/2)*page.rect.width/plan['width']
                    y = (box['y']+box['h']/2)*page.rect.height/plan['height']
                    with Image.open(BytesIO(png(frame))) as im:
                        color = im.getpixel((0,0))[:3]
                    actual = rendered.pixel(int(x),int(y))
                    assert max(abs(a-b) for a,b in zip(actual,color)) <= 3, (color,actual)
    print('Passed LibreOffice multi-slide dimensions, Chinese text, panel labels and color centers.')


def restore(page, good, interop):
    page.click('#mcBookJump')

    def load(book):
        page.set_input_files('#mcBookFile', file_payload('slides.json','application/json',json.dumps(book).encode()))
        expect(page.locator('#collage[aria-busy]')).to_have_count(0)

    load(good)
    expect(page.locator('#mcBookList li')).to_have_count(2)
    assert json.loads(download(page, 'mcBookSave')) == good
    last = good['items'][-1]['page']['frames'][-1]
    damaged = bytearray(png(last))
    damaged[-8] ^= 1
    broken_png = 'data:image/png;base64,' + base64.b64encode(damaged).decode()
    skewed_box = dict(last['box'], w=last['box']['w']/2)
    for field, value in [('x', -100), ('src', 'data:image/png;base64,AAAA'), ('src', broken_png),
                         ('box', skewed_box), ('src', 'https://example.invalid/no')]:
        broken = deepcopy(good)
        broken['items'][-1]['page']['frames'][-1][field] = value
        load(broken)
        expect(page.locator('#mcBookMessage.problem')).to_be_visible()
    assert json.loads(download(page, 'mcBookSave')) == good
    result = download(page, 'mcBookPptx')
    verify_pptx(result, good['items'])
    if interop:
        verify_office(result, good['items'])
    if os.environ.get('OFC_RESULTS'):
        dest = Path(os.environ['OFC_RESULTS'])
        dest.mkdir(parents=True, exist_ok=True)
        (dest / 'slides-demo.pptx').write_bytes(result)
    load(good)
    expect(page.locator('#mcBookList li')).to_have_count(4)
    verify_pptx(download(page, 'mcBookPptx'), good['items'] * 2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--interop', action='store_true', help='Also render with LibreOffice')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        errors = []
        html = (BASE['ROOT'] / 'Workbench.html').read_text(encoding='utf-8')

        def new_page():
            page = browser.new_page()
            page.context.set_offline(True)
            page.set_default_timeout(8000)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('request', lambda r: errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
            page.set_content(html)
            page.click('#tabCollage')
            return page

        p = new_page()
        book = capture(p)
        p.close()
        restore(new_page(), book, args.interop)
        assert not errors, errors
        browser.close()
    print('Passed multi-slide snapshots, privacy, restore, invalid input recovery, 2- and 4-slide PPTX checks.')


if __name__ == '__main__':
    main()
