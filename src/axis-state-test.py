"""Offline browser regression for calibrated projects, visibility and export boundaries."""
import base64
from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
import runpy
import shutil
import struct
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


TOOLS = runpy.run_path(str(Path(__file__).with_name('collage-browser.py')))
download, payload = TOOLS['download'], TOOLS['file_payload']
NS = TOOLS['NS']


def save(page):
    return json.loads(download(page, 'mcSave'))


def proof(page):
    if page.get_attribute('#mcProof', 'open') is None:
        page.click('#mcProof > summary')
    return json.loads(download(page, 'mcSaveProof'))


def load(page, data):
    file = payload('collage.json', 'application/json', json.dumps(data).encode())
    page.set_input_files('#mcLoadFile', file)


def ready(page):
    expect(page.locator('#mcView g[data-panel] image')).to_have_count(4)
    expect(page.locator('#mcPptx')).to_be_enabled()


def demo(page):
    page.click('#mcAxisDemo')
    ready(page)
    page.select_option('#mcAxisMode', 'text')
    original = save(page)
    assert original['format'] == 'OFC-collage-2'
    assert original['plan']['axisMode'] == 'text'
    assert all(s['axis']['textPx'] > 0 for s in original['plan']['slots'])
    # An invalid edit must stay local to the dialog. Cancel must discard
    # even a valid change previously staged on another panel.
    page.click('#mcAxisSetup')
    page.fill('#axText', '15')
    page.click('#axList button:nth-child(2)')
    page.fill('#axL', '-1')
    expect(page.locator('#axApply')).to_be_disabled()
    page.click('#axCancel')
    assert save(page) == original
    return original


def reopen(page, original):
    load(page, original)
    ready(page)
    expect(page.locator('#mcAxisMode')).to_have_value('text')
    assert save(page) == original
    report = proof(page)['alignment']
    assert report['active'] and report['count'] == 4 and report['deltaTextMm'] < 1e-8

    # Fail validation on the last photo, after earlier pictures have decoded.
    for key, value in [('w', 1), ('x', -1), ('textPx', 0), ('unexpected', 'data')]:
        bad = deepcopy(original)
        bad['plan']['slots'][-1]['axis'][key] = value
        load(page, bad)
        expect(page.locator('#mcStatus.problem')).to_be_visible()
        ready(page)
        assert save(page) == original


def legacy(page, original):
    old = deepcopy(original)
    old['format'] = 'OFC-collage-1'
    del old['plan']['axisMode']
    for slot in old['plan']['slots']:
        del slot['axis']
    load(page, old)
    ready(page)
    expect(page.locator('#mcAxisMode')).to_be_disabled()
    assert 'alignment' not in proof(page)
    assert save(page) == old
    unexpected_axis = deepcopy(old)
    unexpected_axis['plan']['slots'][0]['axis'] = original['plan']['slots'][0]['axis']
    no_markers = dict(old, format='OFC-collage-2', plan=dict(old['plan'], axisMode='width'))
    for bad in (dict(original, format='OFC-collage-1'), unexpected_axis, no_markers):
        load(page, bad)
        expect(page.locator('#mcStatus.problem')).to_be_visible()
        assert save(page) == old


def replace_photo(page, original):
    load(page, original)
    ready(page)
    prior = original['plan']['slots']
    photo = prior[0]['photo']
    width, height = struct.unpack_from('>II', base64.b64decode(photo['src'].split(',')[1]), 16)
    replacement = TOOLS['png_swatch']((23, 61, 92), width, height)
    page.set_input_files('#mcReplacement', payload(photo['name'], 'image/png', replacement))
    expect(page.locator('#mcView g[data-panel="0"] .mc-axis-guide')).to_have_attribute('display', 'none')
    changed = save(page)['plan']['slots']
    assert 'axis' not in changed[0] and changed[0]['caption'] == prior[0]['caption']
    assert changed[0]['photo']['name'] == photo['name'] and changed[0]['photo']['src'] != photo['src']
    assert changed[1:] == prior[1:]
    assert proof(page)['alignment']['count'] == 3
    page.click('#mcUndo')
    assert save(page) == original


def cropping(page, original):
    load(page, original)
    ready(page)
    page.select_option('#mcFit', 'cover')
    partial = proof(page)
    assert partial['alignment']['count'] == 3 and partial['alignment']['active']
    assert 'axisMm' not in partial['panels'][0] and partial['panels'][0]['cropped']
    page.click('#mcApplyFit')
    expect(page.locator('#mcAxisMode')).to_be_disabled()
    expect(page.locator('#mcSvg')).to_be_enabled()
    assert 'alignment' not in proof(page)
    paused = save(page)['plan']
    assert paused['axisMode'] == 'text' and all(s['axis'] for s in paused['slots'])
    page.select_option('#mcFit', 'contain')
    page.click('#mcApplyFit')
    expect(page.locator('#mcAxisMode')).to_have_value('text')
    resumed = proof(page)['alignment']
    assert resumed['active'] and resumed['count'] == 4 and resumed['mode'] == 'text'
    assert save(page) == original


def spare(page, original):
    load(page, original)
    ready(page)
    page.click('#mcPickTemplates button[data-pattern="ABC"]')
    expect(page.locator('#mcTray .spare')).to_have_count(1)
    page.select_option('#mcFit', 'cover')
    page.click('#mcApplyFit')
    slots = save(page)['plan']['slots']
    assert all(s['fit'] == 'cover' for s in slots[:3])
    assert slots[3] == original['plan']['slots'][3]
    report = proof(page)
    assert 'alignment' not in report and len(report['panels']) == 3
    page.click('#mcPickTemplates button[data-pattern="AB/CD"]')
    report = proof(page)
    assert report['alignment']['count'] == 1 and report['alignment']['active']
    assert report['panels'][3]['axisMm']


def share(page, original):
    load(page, original)
    ready(page)
    recipe = json.loads(download(page, 'mcSaveRecipe'))
    assert recipe['format'] == 'OFC-recipe-1'
    assert set(recipe['plan']) == {'width', 'height', 'gap', 'margin', 'pattern', 'slots',
                                   'labels', 'dpi', 'theme', 'pt'}
    assert all(set(slot) == {'fit', 'x', 'y'} for slot in recipe['plan']['slots'])
    expect(page.locator('#mcView .mc-axis-guide[display="inline"]')).to_have_count(4)
    expect(page.locator('#mcGuides')).to_be_checked()
    svg, png = download(page, 'mcSvg'), download(page, 'mcPng')
    tree = ET.fromstring(svg)
    assert len(tree.findall('.//svg:rect', NS)) == 1  # page background only
    assert b'mc-axis-guide' not in svg and b'stroke-dasharray' not in svg
    with ZipFile(BytesIO(download(page, 'mcPptx'))) as deck:
        slide = ET.fromstring(deck.read('ppt/slides/slide1.xml'))
        assert len(slide.findall('.//p:pic', NS)) == 4
        assert len(slide.findall('.//p:sp', NS)) == 8  # captions and labels only
        assert not slide.findall('.//p:cxnSp', NS)
    page.uncheck('#mcGuides')
    assert download(page, 'mcSvg') == svg
    assert download(page, 'mcPng') == png


def main():
    html = (TOOLS['ROOT'] / 'Workbench.html').read_text(encoding='utf-8')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        errors = []

        def exercise(test, *args):
            page = browser.new_page(viewport={'width': 1440, 'height': 1024})
            page.context.set_offline(True)
            page.set_default_timeout(10000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            downloads = []
            page.on('download', lambda event: downloads.append(event.suggested_filename))
            page.set_content(html)
            page.click('#tabCollage')
            result = test(page, *args)
            page.close()
            assert not errors, errors
            assert len(downloads) <= 7, downloads
            return result

        original = exercise(demo)
        for test in (reopen, legacy, replace_photo, cropping, spare, share):
            exercise(test, original)
        browser.close()
        print('Passed calibrated project restore, v1 compatibility, crop pause, spare privacy and clean exports.')


if __name__ == '__main__':
    main()
