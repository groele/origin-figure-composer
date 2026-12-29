"""Optional offline round trip with LibreOffice and Inkscape on PATH.

Python packages: playwright, python-docx, openpyxl, python-pptx, Pillow, PyMuPDF.
Set OFC_CHROMIUM, OFC_SOFFICE or OFC_INKSCAPE to override executable paths.
"""
from io import BytesIO
import os
from pathlib import Path
import runpy
import shutil
import subprocess
from tempfile import TemporaryDirectory

from docx import Document
import fitz
from openpyxl import Workbook
from openpyxl.drawing.image import Image as SheetPicture
from PIL import Image
from playwright.sync_api import sync_playwright
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.util import Inches


TOOLS = runpy.run_path(str(Path(__file__).resolve().with_name('collage-browser.py')))
SIZE, DPI, CAPTION = (TOOLS[k] for k in ('SIZE', 'DPI', 'CAPTION'))


def fixtures(folder):
    doc, book, deck = Document(), Workbook(), Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    for i, raw in enumerate(TOOLS['SWATCHES']):
        doc.add_picture(BytesIO(raw))
        book.active.add_image(SheetPicture(BytesIO(raw)), f'A{10*i+1}')
        slide.shapes.add_picture(BytesIO(raw), Inches(3*i), Inches(1))
    for kind, model in [('docx', doc), ('xlsx', book), ('pptx', deck)]:
        path = folder / ('input.' + kind)
        model.save(str(path))
        yield path


def roundtrip(browser, html, source):
    page = browser.new_page(viewport={'width': 1440, 'height': 1024})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.context.set_offline(True)
    page.set_default_timeout(8000)
    page.set_content(html)
    page.click('#tabCollage')
    page.set_input_files('#mcOfficeFile', source)
    TOOLS['ready'](page)
    page.locator('#mcView g[data-panel="0"]').click()
    page.fill('#mcCaption', CAPTION)
    page.press('#mcCaption', 'Tab')
    base = source.with_name('export-' + source.suffix[1:])
    for ext in ('pptx', 'svg', 'png'):
        data = TOOLS['download'](page, 'mc' + ext.capitalize())
        base.with_suffix('.' + ext).write_bytes(data)
    page.close()
    assert not errors, errors
    return base


def verify(base):
    pptx, svg, png = (base.with_suffix('.' + ext) for ext in ('pptx', 'svg', 'png'))
    images = TOOLS['check_slides'](pptx.read_bytes(), caption=CAPTION)
    assert TOOLS['check_svg'](svg.read_bytes()) == images
    TOOLS['check_png'](png.read_bytes())
    deck = Presentation(str(pptx))
    assert len(deck.slides) == 1 and (deck.slide_width.mm, deck.slide_height.mm) == SIZE
    shapes = deck.slides[0].shapes
    # PptxGenJS writes editable text in ordinary shapes as well as text boxes.
    text = [s.text for s in shapes if s.has_text_frame]
    assert text.count(CAPTION) == 1, text
    pictures = [s for s in shapes if s.shape_type == MSO_SHAPE_TYPE.PICTURE]
    assert len(pictures) == len(TOOLS['SWATCHES']) == 3

    # Use a private LibreOffice profile, even when a desktop session is open.
    profile = (base.parent / 'profile').as_uri()
    raster = base.with_name(base.name + '-inkscape.png')
    subprocess.run([os.getenv('OFC_SOFFICE', 'soffice'), '-env:UserInstallation=' + profile,
                    '--headless', '--convert-to', 'pdf', '--outdir', str(base.parent), str(pptx)],
                   check=True, timeout=60, cwd=base.parent)
    subprocess.run([os.getenv('OFC_INKSCAPE', 'inkscape'), str(svg), '--export-area-page',
                    f'--export-dpi={DPI}', f'--export-filename={raster}'],
                   check=True, timeout=60, cwd=base.parent)
    with fitz.open(base.with_suffix('.pdf')) as pdf, Image.open(png) as browser, Image.open(raster) as inkscape:
        assert len(pdf) == 1
        page = pdf[0]
        for pt, mm in zip((page.rect.width, page.rect.height), SIZE):
            assert abs(pt * 25.4 / 72 - mm) < 0.1, page.rect
        assert browser.size == inkscape.size == tuple(round(mm * DPI / 25.4) for mm in SIZE)
        rendered = page.get_pixmap()
        # Check the same point in all outputs. Deriving it from PPTX shapes
        # catches swapped images and keeps the check independent of PDF order.
        for pic, raw in zip(pictures, TOOLS['SWATCHES']):
            x = (pic.left + pic.width / 2) / deck.slide_width
            y = (pic.top + pic.height / 2) / deck.slide_height
            with Image.open(BytesIO(raw)) as swatch:
                expected = swatch.getpixel((0, 0))
            for im in (browser, inkscape):
                actual = im.getpixel((int(x * im.width), int(y * im.height)))[:3]
                assert actual == expected, (im.filename, actual, expected)
            actual = rendered.pixel(int(x * page.rect.width), int(y * page.rect.height))
            assert max(abs(a - b) for a, b in zip(actual, expected)) <= 3, (base.name, actual, expected)
    print('Passed', base.name, 'PPTX caption, page dimensions and all three color centers.')


def main():
    html = (TOOLS['ROOT'] / 'Workbench.html').read_text(encoding='utf-8')
    with TemporaryDirectory(prefix='ofc-interop-') as tmp:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
            exports = [roundtrip(browser, html, source) for source in fixtures(Path(tmp).resolve())]
            browser.close()
        for base in exports:
            verify(base)


if __name__ == '__main__':
    main()
