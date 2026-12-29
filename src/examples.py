"""Generate the six optional offline examples exclusively from analytic plots."""
import argparse
from io import BytesIO
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
download = runpy.run_path(str(ROOT / 'src' / 'collage-browser.py'))['download']


def generate(folder):
    project = folder / 'example.json'
    subprocess.run([sys.executable, '-B', str(ROOT / 'integrations' / 'example_matplotlib.py'),
                    str(project)], check=True, env=dict(os.environ, MPLCONFIGDIR=str(folder/'config')))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        page = browser.new_page()
        page.context.set_offline(True)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content((ROOT / 'Workbench.html').read_text(encoding='utf-8'))
        page.click('#tabCollage')
        page.set_input_files('#mcLoadFile', project)
        expect(page.locator('#mcView image')).to_have_count(4)
        page.click('#mcBookJump')
        for i, (mode, name) in enumerate([('off', '原始排版'), ('width', '轴框等宽')]):
            page.select_option('#mcAxisMode', mode)
            page.click('#mcBookAdd')
            entries = page.locator('#mcBookList input')
            expect(entries).to_have_count(i+1)
            entries.last.fill(name)
            entries.last.press('Tab')
        for action, name in [('mcBookSave','book.json'), ('mcBookPptx','slides.pptx'),
                             ('mcPdf','example.pdf'), ('mcPng','example.png'), ('mcPptx','example.pptx')]:
            data = download(page, action)
            if name.endswith('pptx'):
                with ZipFile(BytesIO(data)) as slides:
                    assert not slides.testzip()
                    assert ('ppt/slides/slide2.xml' in slides.namelist()) == (name == 'slides.pptx')
            (folder / name).write_bytes(data)
        assert [i['name'] for i in json.loads((folder / 'book.json').read_bytes())['items']] == ['原始排版','轴框等宽']
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, help='A new directory for examples')
    dest = parser.parse_args().directory
    if dest.exists():
        parser.error('Choose a new directory')
    with TemporaryDirectory() as temporary:
        source = Path(temporary)
        generate(source)
        dest.mkdir()
        for file in source.iterdir():
            if file.is_file():
                shutil.copyfile(file, dest / file.name)
