"""Offline round trip between the workbench and the default review CLI."""
from copy import deepcopy
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CLI = ROOT / 'ai' / 'ofc_review.py'
TOOLS = runpy.run_path(str(ROOT / 'src' / 'collage-browser.py'))
download = TOOLS['download']
PRIVATE = 'KEEP_LOCAL_ONLY'


def request(page, count, cropped):
    raw = download(page, 'mcReviewExport')
    assert len(raw) <= 32 * 1024
    data = json.loads(raw)
    assert set(data) == {'format', 'requestId', 'dpi', 'panels', 'candidates', 'issues'}
    assert data['format'] == 'OFC-review-1' and data['requestId']
    ids = [chr(65 + i) for i in range(count)]
    assert [p['id'] for p in data['panels']] == ids
    for panel in data['panels']:
        assert set(panel) == {'id', 'dpi', 'visible', 'axisWidth', 'axisHeight', 'textHeight'}
        assert panel['dpi'] > 0
        if cropped and panel['id'] == 'A':
            assert panel['axisWidth'] is panel['axisHeight'] is panel['textHeight'] is None
        else:
            assert panel['axisWidth'] > 0 and panel['axisHeight'] > 0
    assert bool(data['candidates']) == (not cropped)
    for c in data['candidates']:
        assert set(c) == {'id', 'coverage', 'minDpi', 'lowDpi'}
    for issue in data['issues']:
        assert set(issue) == {'code', 'panels'} and set(issue['panels']) <= set(ids)
    for private in ('data:image', 'blob:', 'demo-', '.png', '正弦波', '指数衰减', '高斯脉冲', '阻尼振荡', PRIVATE):
        assert private not in json.dumps(data, ensure_ascii=False)
    return raw, data


def local_review(page, count=4, cropped=False):
    raw, data = request(page, count, cropped)
    with TemporaryDirectory(prefix='ofc-local-review-') as tmp:
        folder = Path(tmp)
        source, result = folder / 'request.json', folder / 'review-result.json'
        source.write_bytes(raw)
        # Give the default process only OS runtime paths. No credentials,
        # service settings, plugins or network providers are needed here.
        env = {k: os.environ[k] for k in ('PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR') if k in os.environ}
        subprocess.run([sys.executable, '-B', str(CLI), source.name, '-o', result.name],
                       cwd=folder, env=env, check=True, timeout=20)
        assert source.read_bytes() == raw
        response = json.loads(result.read_bytes())
    assert set(response) == {'format', 'requestId', 'provider', 'choice', 'priorities'}
    assert response['format'] == 'OFC-advice-1' and response['provider'] == 'rules'
    assert response['requestId'] == data['requestId']
    assert response['choice'] == (data['candidates'][0]['id'] if data['candidates'] else None)
    assert response['priorities'] == [issue['code'] for issue in data['issues']]
    return response


def upload(page, response, accepted=False):
    raw = response if isinstance(response, bytes) else json.dumps(response).encode()
    page.set_input_files('#mcReviewFile', TOOLS['file_payload']('answer.json', 'application/json', raw))
    expect(page.locator('#collage[aria-busy]')).to_have_count(0)
    if accepted:
        expect(page.locator('#mcReviewStatus:not(.problem)')).to_contain_text('已核对')
    else:
        expect(page.locator('#mcReviewStatus.problem')).to_be_visible()


def exercise(page):
    before = download(page, 'mcSave')
    answer = local_review(page)
    for changes in ({'format':'OFC-advice-9'}, {'requestId':'unrelated'},
                    {'choice':'L9999'}, {'priorities':['UNKNOWN_ACTION']},
                    {'notes':'<img src="https://example.invalid/image">'}):
        broken = deepcopy(answer)
        broken.update(changes)
        upload(page, broken)
        # A rejected file must not consume the valid request or leave
        # a previous error state that can hide the next test outcome.
        upload(page, answer, accepted=True)
    upload(page, b'{')
    assert download(page, 'mcSave') == before
    upload(page, answer, accepted=True)
    assert download(page, 'mcSave') == before
    use = page.locator('#mcReviewUse')
    expect(use).to_be_visible()
    suggested = page.inner_text('#mcReviewLayout')
    assert suggested != json.loads(before)['plan']['pattern']
    use.click()
    after = json.loads(download(page, 'mcSave'))['plan']
    assert after['pattern'] == suggested
    assert after['slots'] == json.loads(before)['plan']['slots']
    page.click('#mcUndo')
    assert download(page, 'mcSave') == before
    return answer


def stale(page, other):
    # Opening the same demo again is not a request in this browser session.
    before = download(page, 'mcSave')
    upload(page, other)
    assert download(page, 'mcSave') == before
    own = local_review(page)
    assert own['requestId'] != other['requestId']
    upload(page, own, accepted=True)
    page.select_option('#mcAxisMode', 'height')
    changed = download(page, 'mcSave')
    assert changed != before
    # Editing recomputes the local recommendation. Reject the stale answer
    # without discarding that new recommendation or mutating the project.
    current = page.inner_text('#mcReviewLayout')
    upload(page, own)
    assert download(page, 'mcSave') == changed
    expect(page.locator('#mcReviewLayout')).to_have_text(current)
    expect(page.locator('#mcReviewUse')).to_be_visible()


def candidates(page):
    page.click('#mcPickTemplates button[data-pattern="ABC"]')
    expect(page.locator('#mcTray .spare')).to_have_count(1)
    response = local_review(page, count=3)
    upload(page, response, accepted=True)
    page.click('#mcView g[data-panel="0"]')
    page.select_option('#mcFit', 'cover')
    response = local_review(page, count=3, cropped=True)
    upload(page, response, accepted=True)
    expect(page.locator('#mcReviewUse')).not_to_be_visible()


def main():
    html = (ROOT / 'Workbench.html').read_text(encoding='utf-8')
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        try:
            def demo():
                page = browser.new_page()
                page.context.set_offline(True)
                page.set_default_timeout(8000)
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.on('request', lambda r: errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
                page.set_content(html)
                page.click('#axisLaunch')
                expect(page.locator('#mcView image')).to_have_count(4)
                page.fill('#mcCaption', PRIVATE)
                page.press('#mcCaption', 'Tab')
                page.click('#mcPickTemplates button[data-pattern="A/B/C/D"]')
                page.click('#mcReview > summary')
                return page

            page = demo()
            answer = exercise(page)
            page.close()
            page = demo()
            stale(page, answer)
            page.close()
            candidates(demo())
            assert not errors, errors
        finally:
            browser.close()
    print('Passed offline review CLI, privacy, round trip, invalid/stale advice and candidate isolation.')


if __name__ == '__main__':
    main()
