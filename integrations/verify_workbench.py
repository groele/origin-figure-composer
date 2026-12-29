"""Verify an Agg project via the real offline editor, report, SVG and PPTX."""
from pathlib import Path
import json
import os
import runpy
import shutil
import warnings
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright

from example_matplotlib import example

ROOT = Path(__file__).resolve().parent.parent
checks = runpy.run_path(str(ROOT / 'src' / 'axis-export-test.py'))
download = checks['download']


def exercise(path):
    plan = json.loads(path.read_bytes())['plan']
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        page = browser.new_page()
        page.context.set_offline(True)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content((ROOT / 'Workbench.html').read_text(encoding='utf-8'))
        page.click('#tabCollage')
        page.set_input_files('#mcLoadFile', path)
        expect(page.locator('#mcAxisMode')).to_have_value('width')
        expect(page.locator('#mcView image')).to_have_count(4)
        page.click('#mcFontHelp')
        proof = json.loads(download(page, 'mcSaveProof'))
        assert proof['summary']['minDpi'] >= 300 and proof['summary']['layoutIssues'] == 0
        assert proof['alignment']['active'] and proof['alignment']['count'] == 4
        for fmt in ('Svg', 'Pptx'):
            data = download(page, 'mc'+fmt)
            rows = checks['read_'+fmt.lower()](data, plan)
            spread = checks['verify_geometry'](fmt, rows, plan, proof)
            assert max(spread.values()) < checks['TOLERANCE_MM'], spread
            print('Matplotlib to', fmt, 'verified (mm)', spread)
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    with TemporaryDirectory() as folder:
        with warnings.catch_warnings():
            warnings.filterwarnings('error', message='面板 .*超出画布.*')
            exercise(example(Path(folder) / 'example.json'))
