"""Offline calibration gestures, review and font correction checks."""
import json
import os
from pathlib import Path
import runpy
import shutil

from playwright.sync_api import expect, sync_playwright

TOOLS = runpy.run_path(str(Path(__file__).resolve().with_name('collage-browser.py')))
download = TOOLS['download']


def edit(page):
    page.click('#axisLaunch')
    expect(page.locator('#mcView image')).to_have_count(4)
    expect(page.locator('#mcView .mc-axis-guide:visible')).to_have_count(4)
    page.uncheck('#mcGuides')
    expect(page.locator('#mcView .mc-axis-guide:visible')).to_have_count(0)
    page.click('#mcFontHelp')
    page.select_option('#mcFontAnchor', 'B')
    report = json.loads(download(page, 'mcSaveProof'))
    advice = report['fontAdvice']
    assert advice['reference'] == 'B'
    assert advice['target'] == 'width'
    for panel in report['panels']:
        assert abs(panel['textMm'] * advice['factors'][panel['id']] - report['panels'][1]['textMm']) < 1e-8

    page.select_option('#mcAxisMode', 'text')
    revised = json.loads(download(page, 'mcSaveProof'))
    assert abs(revised['alignment']['deltaTextMm']) < 1e-8
    for key, value in advice['factors'].items():
        assert abs(revised['fontAdvice']['factors'][key] - value) < 1e-8
    page.select_option('#mcFontTarget', 'height')
    assert json.loads(download(page, 'mcSaveProof'))['fontAdvice']['target'] == 'height'
    page.select_option('#mcAxisMode', 'width')
    before = json.loads(download(page, 'mcSave'))
    page.click('#mcAxisSetup')
    page.fill('#axL', '132.25')
    handle = page.locator('#axHandles circle').first.bounding_box()
    x, y = handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2
    page.mouse.click(x + 3, y + 1)
    assert page.input_value('#axL') == '132.25'
    page.mouse.move(x + 2, y)
    page.mouse.down()
    page.mouse.move(x + 32, y + 8)
    page.mouse.up()
    assert float(page.input_value('#axL')) > 147
    page.fill('#axR', '1')
    expect(page.locator('#axApply')).to_be_disabled()
    page.press('#axR', 'Escape')
    expect(page.locator('#axEditor')).not_to_be_visible()
    assert json.loads(download(page, 'mcSave')) == before

    page.click('#mcAxisSetup')
    page.click('#axClear')
    c = page.locator('#axCanvas').bounding_box()

    def drag(x1, y1, x2, y2):
        page.mouse.move(c['x'] + c['width']*x1, c['y'] + c['height']*y1)
        page.mouse.down()
        page.mouse.move(c['x'] + c['width']*x2, c['y'] + c['height']*y2, steps=3)
        page.mouse.up()

    drag(.8, .9, .2, .1)
    for key, expected in [('L', .2*726), ('R', .8*726), ('T', .1*443), ('B', .9*443)]:
        assert abs(float(page.input_value('#ax' + key)) - expected) < 2
    page.select_option('#axMode', 'text')
    expect(page.locator('#axApply')).to_be_disabled()
    page.click('#axType')
    drag(.4, .5, .4, .55)
    assert abs(float(page.input_value('#axText')) - 22.15) < 2
    page.select_option('#axZoom', '4')
    page.click('#axPan')
    stage = page.locator('#axStage')
    scroll = stage.evaluate('e=>e.scrollLeft')
    c = stage.bounding_box()
    drag(.4, .6, .6, .6)
    assert stage.evaluate('e=>e.scrollLeft') < scroll - 10
    page.click('#axApply')
    expect(page.locator('#mcAxisMode')).to_have_value('text')
    page.click('#mcUndo')
    assert json.loads(download(page, 'mcSave')) == before

    page.click('#mcAxisSetup')
    page.click('#axClear')
    page.click('#axFind')
    expect(page.locator('#axL')).to_have_value('132')
    page.click('#axApply')
    page.select_option('#mcAxisMode', 'text')
    expect(page.locator('#mcPptx')).to_be_disabled()
    page.select_option('#mcAxisMode', 'height')
    expect(page.locator('#mcPptx')).to_be_enabled()
    page.click('#mcAxisSetup')
    for width in (320, 768, 1200):
        page.set_viewport_size({'width': width, 'height': 840})
        assert page.locator('#axEditor').evaluate('d=>d.scrollWidth<=d.clientWidth')
    page.click('#axCancel')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        page = browser.new_page(viewport={'width': 1440, 'height': 1024})
        page.set_default_timeout(6000)
        page.context.set_offline(True)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content((TOOLS['ROOT'] / 'Workbench.html').read_text(encoding='utf-8'))
        edit(page)
        assert not errors, errors
        browser.close()
        print('Passed calibration clicks, dragging, zoom, undo, cancellation, font factors and missing measurements.')
