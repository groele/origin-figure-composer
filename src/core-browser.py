"""Offline browser integration for recipes, print checks and the Origin bridge."""
import json
import math
import os
from pathlib import Path
import runpy
import shutil
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

TOOLS = runpy.run_path(str(Path(__file__).resolve().with_name('collage-browser.py')))
ROOT = TOOLS['ROOT']
sys.path.insert(0, str(ROOT / 'native'))
from origin_bridge import export_project

download, payload, ready = (TOOLS[k] for k in ('download', 'file_payload', 'ready'))
swatches, names = TOOLS['SWATCHES'], TOOLS['SOURCE_NAMES']


def expand(page, selector):
    if page.get_attribute(selector, 'open') is None:
        page.click(selector + ' > summary')


def photos(page, images):
    page.set_input_files('#mcFiles', [payload(names[i], 'image/png', image)
                                      for i, image in enumerate(images)])


def shareable(page, button):
    obj = json.loads(download(page, button))
    text = json.dumps(obj, ensure_ascii=False)
    for private in (*names, TOOLS['CAPTION'], TOOLS['SPARE_CAPTION'], 'data:image/', 'blob:'):
        assert private not in text, private
    return obj


def recipe_and_proof(page):
    page.click('#tabCollage')
    photos(page, [*swatches, TOOLS['png_swatch']((255, 230, 20), 64, 40)])
    expect(page.locator('#mcView g[data-panel] image')).to_have_count(4)
    page.click('#mcView g[data-panel="3"]')
    page.fill('#mcCaption', TOOLS['SPARE_CAPTION'])
    page.press('#mcCaption', 'Tab')
    page.click('#mcPickTemplates button[data-pattern="AA/BC"]')
    ready(page)
    expect(page.locator('#mcTray .spare')).to_have_count(1)
    page.click('#mcView g[data-panel="0"]')
    page.select_option('#mcFit', 'cover')
    page.press('#mcX', 'Home')
    page.press('#mcY', 'End')
    page.fill('#mcCaption', TOOLS['CAPTION'])
    page.press('#mcCaption', 'Tab')
    recipe = shareable(page, 'mcSaveRecipe')
    assert recipe['format'] == 'OFC-recipe-1'
    assert len(recipe['plan']['slots']) == 3
    assert recipe['plan']['slots'][0] == {'fit': 'cover', 'x': 0, 'y': 100}

    expand(page, '#mcProof')
    proof = shareable(page, 'mcSaveProof')
    assert proof['format'] == 'OFC-proof-1' and proof['targetDpi'] == 300
    assert proof['targetPx'] == {'w': 2126, 'h': 1417}
    assert [proof['summary'][k] for k in ('placed', 'missing', 'cropped', 'lowDpi')] == [3, 0, 1, 3]
    first = proof['panels'][0]
    assert first['cropped'] and 0 < first['visiblePercent'] < 100
    # A spans 180 mm minus two 7 mm margins. Its 96 px width limits print DPI.
    assert math.isclose(first['dpi'], 96 * 25.4 / 166)
    expect(page.locator('#mcProofRows button[data-index]')).to_have_count(3)
    page.click('#mcProofRows button[data-index="1"]')
    expect(page.locator('#mcView g[data-panel="1"]')).to_have_attribute('aria-pressed', 'true')
    page.select_option('#mcDpi', '150')
    expand(page, '#mcProof')
    revised = shareable(page, 'mcSaveProof')
    assert revised['targetDpi'] == 150
    assert revised['panels'][0]['dpi'] == first['dpi']
    assert revised['panels'][0]['requiredPx']['w'] < first['requiredPx']['w']
    return recipe


def reuse(page, recipe):
    page.click('#tabCollage')
    page.set_input_files('#mcRecipeFile', payload('recipe.json', 'application/json', json.dumps(recipe).encode()))
    expect(page.locator('#mcY')).to_have_value('100')
    photos(page, swatches)
    ready(page)
    assert shareable(page, 'mcSaveRecipe') == recipe
    saved = json.loads(download(page, 'mcSave'))
    slots = saved['plan']['slots']
    assert [s['photo']['name'] for s in slots] == list(names[:3])
    assert all(s['caption'] == '' for s in slots)
    assert (slots[0]['fit'], slots[0]['x'], slots[0]['y']) == ('cover', 0, 100)
    invalid = json.loads(json.dumps(recipe))
    invalid['plan']['slots'][-1]['photo'] = {'name': 'injected.png'}
    for bad in (b'{', json.dumps(invalid).encode()):
        page.set_input_files('#mcRecipeFile', payload('bad.json', 'application/json', bad))
        expect(page.locator('#mcStatus.problem')).to_be_visible()
        ready(page)
        assert json.loads(download(page, 'mcSave')) == saved


def cache_invalidation(page):
    """Exercise real canvas encodes, crop moves, replacements and undo."""
    page.click('#tabCollage')
    photos(page, swatches)
    ready(page)
    page.evaluate("""() => {
        const original=HTMLCanvasElement.prototype.toBlob;
        window.encodes=0;
        HTMLCanvasElement.prototype.toBlob=function(...args){
            window.encodes++;return original.apply(this,args);
        };
        window.firstImage=document.querySelector('#mcView image');
    }""")

    def export(expected_calls):
        content = TOOLS['check_svg'](download(page, 'mcSvg'))
        assert page.evaluate('window.encodes') == expected_calls
        return content

    initial = export(3)
    page.fill('#mcCaption', 'Sample')
    page.press('#mcCaption', 'Tab')
    page.fill('#mcPt', '12')
    page.press('#mcPt', 'Tab')
    assert page.evaluate("document.querySelector('#mcView image') === window.firstImage")
    assert export(3) == initial
    page.select_option('#mcFit', 'cover')
    cropped = export(4)
    assert cropped[0] != initial[0] and cropped[1:] == initial[1:]
    # A solid swatch looks identical after a pan, but its new source rectangle
    # must still be re-encoded so real plots cannot show an old crop.
    page.press('#mcX', 'End')
    export(5)
    replacement = TOOLS['png_swatch']((21, 62, 118), 96, 76)
    page.set_input_files('#mcReplacement', payload(names[0], 'image/png', replacement))
    expect(page.locator('#mcX')).to_have_value('50')
    changed = export(6)
    assert changed[0] != cropped[0] and changed[1:] == cropped[1:]
    page.click('#mcUndo')
    assert export(6) == cropped
    page.click('#mcNew')
    expect(page.locator('#mcPptx')).to_be_disabled()
    expect(page.locator('#mcView image')).to_have_count(0)
    page.click('#mcUndo')
    assert export(6) == cropped


def candidate_privacy(page):
    page.click('#tabCollage')
    photos(page, swatches)
    ready(page)
    page.click('#mcPickTemplates button[data-pattern="AB/CD"]')
    page.click('#mcView g[data-panel="3"]')
    page.fill('#mcCaption', TOOLS['SPARE_CAPTION'])
    page.press('#mcCaption', 'Tab')
    page.click('#mcPickTemplates button[data-pattern="AA/BC"]')
    photos(page, swatches[:1])
    ready(page)
    spare = page.locator('#mcTray .spare')
    expect(spare).to_have_count(2)
    expect(spare.first).to_contain_text('仅标题')
    assert TOOLS['SPARE_CAPTION'].encode() not in download(page, 'mcSvg')
    spare.first.click()
    page.click('#mcRemove')
    expect(spare).to_have_count(1)
    expect(spare.first).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#mcCaption')).to_have_value('')
    page.click('#mcRemove')
    expect(spare).to_have_count(0)
    expect(page.locator('#mcView g[aria-pressed="true"]')).to_have_count(1)
    page.click('#mcExportJump')
    expect(page.locator('#mcExports')).to_be_focused()


def origin_roundtrip(page):
    page.select_option('#gridPreset', '1x3')
    expand(page, '#bridge')
    assert download(page, 'bridgeScript') == (ROOT / 'native' / 'origin_bridge.py').read_bytes()
    with page.expect_download() as event:
        page.click('#saveForOrigin')
    assert event.value.suggested_filename == 'layout.json'
    layout = event.value.path().read_bytes()
    assert json.loads(layout) == json.loads(download(page, 'save'))
    origin = json.loads(layout)['plan']
    graph_names = [item['id'] for item in origin['panels']]
    assert len(graph_names) == len(swatches)
    exported = []

    class Graph:
        def __init__(self, name):
            self.name = name

        def save_fig(self, path, *, type, replace, width):
            assert type == 'png' and replace is False and width > 0
            with Path(path).open('xb') as f:
                f.write(swatches[graph_names.index(self.name)])
            exported.append(self.name)
            return str(path)

    class Origin:
        def find_graph(self, name):
            assert name in graph_names
            return Graph(name)

    with TemporaryDirectory(prefix='ofc-bridge-') as folder:
        path = Path(folder) / 'layout.json'
        path.write_bytes(layout)
        output = export_project(Origin(), path)
        assert path.read_bytes() == layout
        assert exported == graph_names
        plan = json.loads(output.read_bytes())['plan']
        assert (plan['width'], plan['height'], plan['pattern']) == (origin['width'], origin['height'], 'ABC')
        assert [s['photo']['name'] for s in plan['slots']] == [name + '.png' for name in graph_names]
        page.click('#tabCollage')
        page.set_input_files('#mcLoadFile', output)
        ready(page)
        page.select_option('#mcLabels', 'lower')
        TOOLS['check_slides'](download(page, 'mcPptx'), (plan['width'], plan['height']))


def main():
    html = (ROOT / 'Workbench.html').read_text(encoding='utf-8')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        errors = []

        def exercise(test, *args):
            page = browser.new_page(viewport={'width': 1440, 'height': 1024})
            page.set_default_timeout(8000)
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.context.set_offline(True)
            page.set_content(html)
            result = test(page, *args)
            page.close()
            assert not errors, errors
            return result

        recipe = exercise(recipe_and_proof)
        exercise(reuse, recipe)
        exercise(origin_roundtrip)
        exercise(cache_invalidation)
        exercise(candidate_privacy)
        browser.close()
        print('Passed private recipes, crop focus, print diagnostics and mock Origin to PPTX.')


if __name__ == '__main__':
    main()
