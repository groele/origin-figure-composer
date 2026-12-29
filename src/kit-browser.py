"""Test the user-facing boundaries between the workbench's six functional areas."""
import csv
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import runpy
import shutil

from playwright.sync_api import expect, sync_playwright

TOOLS = runpy.run_path(str(Path(__file__).with_name('collage-browser.py')))
download = TOOLS['download']


def navigation(page):
    for w in [320, 390, 600, 780, 960, 1100, 1440]:
        page.set_viewport_size({'width':w,'height':960})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), w
        page.click('#mapLaunch')
        expect(page.locator('#toolMap .map-grid > div')).to_have_count(6)
        assert page.locator('#toolMap').evaluate('d=>d.scrollWidth<=d.clientWidth')
        page.click('#openScripts')
        expect(page.locator('#mapScripts')).to_have_attribute('open','')
        page.keyboard.press('Escape')
    page.click('#originFocus')
    expect(page.locator('main aside').first).not_to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('main aside').first).to_be_visible()
    for target in ('bridge','mcAdd','mcAxisSetup','quickLayout','mcSuggest','mcCustom','mcProof',
                   'mcExports','mcBook','mcSaveRecipe'):
        page.click('#mapLaunch')
        page.click('[data-jump="'+target+'"]')
        expect(page.locator('#toolMap')).not_to_be_visible()
        expect(page.locator('#'+target)).to_be_visible()
        assert page.is_visible('#collage') == target.startswith('mc')
    page.click('#mcSuggest summary')
    page.click('#collageFocus')
    expect(page.locator('#mcPickTemplates')).not_to_be_visible()
    page.click('#mapLaunch')
    page.click('[data-jump="mcCustom"]')
    expect(page.locator('#mcPattern')).to_be_visible()


def suggestions(page):
    img = TOOLS['png_swatch']((28, 69, 77), 250, 550)
    page.set_input_files('#mcFiles',[TOOLS['file_payload'](f'{i}.png','image/png',img) for i in range(3)])
    expect(page.locator('#mcView image')).to_have_count(3)
    page.click('#mcPickTemplates [data-pattern="A/B"]')
    page.click('#mcSuggest summary')
    expect(page.locator('#mcChoices button').first).to_have_attribute('data-pattern','AB')
    page.click('#mcChoices button:first-child')
    expect(page.locator('#mcView image')).to_have_count(2)
    for option in ('resolution','area','balanced'):
        page.select_option('#mcPriority',option)
        expect(page.locator('#mcChoices button').first).to_have_attribute('data-pattern','A/B' if option=='resolution' else 'AB')
    saved = json.loads(download(page,'mcSave'))['plan']
    assert [s['photo']['name'] for s in saved['slots']] == ['0.png','1.png','2.png']
    page.select_option('#mcFit','cover')
    expect(page.locator('#mcChoices button')).to_have_count(0)
    page.click('#mcUndo')
    page.click('#mcUndo')
    expect(page.locator('#mcPattern')).to_have_value('A/B')
    page.click('#mcSuggest summary')


def fonts(page):
    page.click('#mcAxisDemo')
    expect(page.locator('#mcView image')).to_have_count(4)
    page.click('#mcFontHelp')
    page.fill('[data-origin-pt="1"]','8')
    proof=json.loads(download(page,'mcSaveProof'))
    expected=8*proof['fontAdvice']['factors']['B']
    data=download(page,'mcSaveType').decode('utf-8-sig')
    assert 'demo-' not in data and '正弦波' not in data
    rows=list(csv.reader(StringIO(data)))
    assert len(rows)==5 and rows[2][7]=='8' and abs(float(rows[2][8])-expected)<0.0051
    page.select_option('#mcAxisMode','text')
    expect(page.locator('[data-origin-pt="1"]')).to_have_value('8')
    page.click('#mcNext')
    expect(page.locator('[data-origin-pt="0"]')).to_have_value('8')
    page.click('#mcUndo')
    expect(page.locator('[data-origin-pt="1"]')).to_have_value('8')


def pdf(page):
    import fitz
    from PIL import Image, ImageChops
    page.select_option('#mcTheme','clear')
    page.select_option('#mcDpi','150')
    blob=download(page,'mcPdf')
    original=Image.open(BytesIO(download(page,'mcPng'))).convert('RGBA')
    expected=Image.new('RGB',original.size,'white')
    expected.paste(original,mask=original.getchannel('A'))
    with fitz.open(stream=blob,filetype='pdf') as doc:
        assert len(doc)==1 and not doc.is_repaired
        sheet=doc[0]
        for n,mm in zip([sheet.rect.width,sheet.rect.height],[180,136]):
            assert abs(n/72*25.4-mm)<.001
        image,=sheet.get_images()
        pix=fitz.Pixmap(doc,image[0])
        actual=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
        assert actual.size==expected.size
        diff=ImageChops.difference(actual,expected).getextrema()
        assert max(v for _,v in diff)<=1,diff
    page.select_option('#mcDpi','1200')
    expect(page.locator('#mcPdf')).to_be_disabled()
    expect(page.locator('#mcSvg')).to_be_enabled()
    print('Verified browser PDF dimensions, all RGB pixels against PNG and overflow blocking.')


if __name__=='__main__':
    import sys
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        page=browser.new_page()
        page.context.set_offline(True)
        page.set_default_timeout(8000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('request',lambda r:errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
        page.set_content((TOOLS['ROOT']/'Workbench.html').read_text(encoding='utf-8'))
        navigation(page)
        suggestions(page)
        fonts(page)
        if '--pdf' in sys.argv:
            pdf(page)
        assert not errors,errors
        browser.close()
        print('Passed feature navigation, layout suggestions, spare and crop isolation and source point worksheet.')
