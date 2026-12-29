"""Verify axis geometry from actual SVG and PPTX downloads, without using JS layout code."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import posixpath
import runpy
import shutil
import struct
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


TOOLS = runpy.run_path(str(Path(__file__).resolve().with_name('collage-browser.py')))
NS, download = TOOLS['NS'], TOOLS['download']
TOLERANCE_MM = 0.01
EMU_PER_MM = 36000


def close(value, expected, field):
    assert abs(value - expected) <= TOLERANCE_MM, (field, value, expected)


def png_bytes(uri):
    prefix, encoded = uri.split(',', 1)
    assert prefix == 'data:image/png;base64', prefix
    return base64.b64decode(encoded, validate=True)


def dimensions(data):
    assert data.startswith(TOOLS['PNG']) and data[12:16] == b'IHDR'
    return struct.unpack_from('>II', data, 16)


def captions(texts, slots):
    assert len({s['caption'] for s in slots}) == 4
    for slot in slots:
        caption = slot['caption']
        assert caption and texts.count(caption) == 1, (caption, texts)


def read_svg(data, plan):
    root = ET.fromstring(data)
    assert root.tag == '{' + NS['svg'] + '}svg'
    for key in ('width', 'height'):
        actual = root.attrib[key]
        assert actual.endswith('mm')
        close(float(actual[:-2]), plan[key], 'SVG ' + key)
    view = tuple(map(float, root.attrib['viewBox'].split()))
    assert view == (0, 0, plan['width'], plan['height']), view
    # The exporter places images directly in millimetre page coordinates.
    assert not any('transform' in node.attrib for node in root.iter())
    captions([''.join(t.itertext()) for t in root.findall('.//svg:text', NS)], plan['slots'])
    rows = []
    for image in root.findall('.//svg:image', NS):
        box = tuple(float(image.attrib[k]) for k in ('x', 'y', 'width', 'height'))
        uri = image.attrib['{http://www.w3.org/1999/xlink}href']
        rows.append((box, png_bytes(uri)))
    assert len(rows) == 4
    return rows


def read_pptx(data, plan):
    with ZipFile(BytesIO(data)) as package:
        assert package.testzip() is None
        pres = ET.fromstring(package.read('ppt/presentation.xml'))
        assert len(pres.findall('.//p:sldId', NS)) == 1
        size = pres.find('p:sldSz', NS)
        for key, dim in [('cx', 'width'), ('cy', 'height')]:
            close(int(size.attrib[key]) / EMU_PER_MM, plan[dim], 'PPTX ' + dim)
        slide = ET.fromstring(package.read('ppt/slides/slide1.xml'))
        # A caption must appear in its own editable shape, not in the picture.
        captions([''.join(t.text or '' for t in body.findall('.//a:t', NS))
                  for body in slide.findall('.//p:sp/p:txBody', NS)], plan['slots'])
        rels = ET.fromstring(package.read('ppt/slides/_rels/slide1.xml.rels'))
        targets = {r.attrib['Id']: r.attrib['Target'] for r in rels
                   if r.attrib['Type'].endswith('/image') and r.get('TargetMode') != 'External'}
        rows = []
        for pic in slide.findall('.//p:spTree/p:pic', NS):
            transform = pic.find('p:spPr/a:xfrm', NS)
            assert all(transform.get(k, '0') in ('0', 'false') for k in ('rot', 'flipH', 'flipV'))
            crop = pic.find('p:blipFill/a:srcRect', NS)
            assert crop is None or all(int(v) == 0 for v in crop.attrib.values())
            offset, extent = transform.find('a:off', NS), transform.find('a:ext', NS)
            box = tuple(int(node.attrib[k]) / EMU_PER_MM for node, k in
                        [(offset, 'x'), (offset, 'y'), (extent, 'cx'), (extent, 'cy')])
            rel = pic.find('.//a:blip', NS).attrib['{' + NS['r'] + '}embed']
            path = posixpath.normpath(posixpath.join('ppt/slides', targets[rel])).lstrip('/')
            rows.append((box, package.read(path)))
        assert len(rows) == 4
        return rows


def verify_geometry(fmt, rows, plan, proof):
    """Map original calibration pixels into the exported pictures of the 2x2 demo."""
    mode = plan['axisMode']
    margin, gap = plan['margin'], plan['gap']
    cell_w = (plan['width'] - 2 * margin - gap) / 2
    cell_h = (plan['height'] - 2 * margin - gap) / 2
    columns = {name: [] for name in ('Width', 'Height', 'Text', 'Left', 'Bottom')}
    for i, ((box, data), slot, report) in enumerate(zip(rows, plan['slots'], proof['panels'], strict=True)):
        tag = f'{fmt} {mode} panel {i+1}'
        px_w, px_h = dimensions(png_bytes(slot['photo']['src']))
        assert dimensions(data) == (px_w, px_h), tag
        x, y, w, h = box
        assert w > 0 and h > 0 and not report['cropped'], tag
        close(w, h * px_w / px_h, tag + ' aspect')
        a = slot['axis']
        sx, sy = w / px_w, h / px_h
        ax, ay = x + sx * a['x'], y + sy * a['y']
        aw, ah, ink = sx * a['w'], sy * a['h'], sy * a['textPx']
        for name, values in [('imageMm', box), ('axisMm', (ax, ay, aw, ah))]:
            for key, value in zip('xywh', values):
                close(value, report[name][key], tag + ' ' + name + '.' + key)
        close(ink, report['textMm'], tag + ' text')
        row, col = divmod(i, 2)
        left = margin + col * (cell_w + gap)
        top = margin + row * (cell_h + gap)
        assert x >= left - TOLERANCE_MM and x + w <= left + cell_w + TOLERANCE_MM, tag
        assert y >= top - TOLERANCE_MM and y + h <= top + cell_h + TOLERANCE_MM, tag
        offsets = (ax - left, top + cell_h - (ay + ah))
        close(offsets[0], report['leftMm'], tag + ' left')
        close(offsets[1], report['bottomMm'], tag + ' bottom')
        for key, value in zip(columns, (aw, ah, ink, *offsets)):
            columns[key].append(value)
    spread = {key: max(values) - min(values) for key, values in columns.items()}
    for key, value in spread.items():
        close(value, proof['alignment']['delta' + key + 'Mm'], f'{fmt} {mode} delta {key}')
    if mode != 'off':
        for key in (mode.title(), 'Left', 'Bottom'):
            close(spread[key], 0, f'{fmt} {mode} alignment {key}')
    return spread


def exercise(page, mode, results):
    page.click('#tabCollage')
    page.click('#mcAxisDemo')
    expect(page.locator('#mcView g[data-panel] image')).to_have_count(4)
    expect(page.locator('#mcAxisMode')).to_have_value('width')
    if page.get_attribute('#mcProof', 'open') is None:
        page.click('#mcProof > summary')
    page.select_option('#mcAxisMode', mode)
    plan = json.loads(download(page, 'mcSave'))['plan']
    assert plan['axisMode'] == mode and len(plan['slots']) == 4
    proof = json.loads(download(page, 'mcSaveProof'))
    alignment = proof['alignment']
    assert alignment['mode'] == mode and alignment['count'] == 4
    assert alignment['active'] == (mode != 'off')
    svg = read_svg(download(page, 'mcSvg'), plan)
    pptx = read_pptx(download(page, 'mcPptx'), plan)
    assert [data for _, data in svg] == [data for _, data in pptx]
    for fmt, rows in [('SVG', svg), ('PPTX', pptx)]:
        results[fmt][mode] = verify_geometry(fmt, rows, plan, proof)


def compare(results):
    for fmt, modes in results.items():
        for key in ('Width', 'Left', 'Bottom'):
            assert modes['off'][key] > modes['width'][key] + TOLERANCE_MM, (fmt, key, modes)
        print(f"{fmt} axis width spread {modes['off']['Width']:.4f} -> "
              f"{modes['width']['Width']:.4f} mm. All four modes passed.")


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        errors = []
        results = {'SVG': {}, 'PPTX': {}}
        html = (TOOLS['ROOT'] / 'Workbench.html').read_text(encoding='utf-8')
        # Independent exports keep each mode below rapid-download limits.
        for mode in ('off', 'width', 'height', 'text'):
            page = browser.new_page(viewport={'width': 1440, 'height': 1024})
            page.context.set_offline(True)
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.set_content(html)
            exercise(page, mode, results)
            page.close()
        compare(results)
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
