"""Offline collage benchmark. Redirect stdout to a JSON file for comparison.

python -B src/benchmark.py --html Workbench.html > measurements.json
Use the same Chromium executable (OFC_CHROMIUM), machine and workload for each run.
UI samples include synchronous event handling and layout, excluding final paint.
SVG samples include creation of the download Blob, excluding validation and disk I/O.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
from statistics import median
from time import perf_counter

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
VIEWPORT = {'width': 1440, 'height': 1024}
WORKLOAD = {'pictures': 26, 'width_px': 640, 'height_px': 400, 'page_mm': [180, 120]}
RUN = r"""async ({pictures: count, width_px: w, height_px: h, page_mm: size}) => {
    const el = id => document.getElementById(id);
    const check = (ok, msg) => { if (!ok) throw new Error(msg); };
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const change = (id, value) => {
        el(id).value = value;
        el(id).dispatchEvent(new Event('change', {bubbles:true}));
    };
    const waitIdle = async () => {
        const root = el('collage');
        // Polling with nested timers adds up to 4 ms to fast, cached exports.
        if (root.getAttribute('aria-busy') === 'true') await new Promise((resolve, reject) => {
            const observer = new MutationObserver(() => {
                if (root.getAttribute('aria-busy') === 'true') return;
                observer.disconnect();
                clearTimeout(timeout);
                resolve();
            });
            const timeout = setTimeout(() => {
                observer.disconnect();
                reject(new Error('Workbench did not return to idle'));
            }, 15000);
            observer.observe(root, {attributes:true, attributeFilter:['aria-busy']});
        });
        check(!el('mcStatus').classList.contains('problem'), el('mcStatus').textContent);
    };
    // Each synthetic graph has a distinct line. Image creation and import are untimed.
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'), transfer = new DataTransfer();
    let inputBytes = 0;
    for (let i = 0; i < count; i++) {
        ctx.fillStyle = 'white'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#283e4c'; ctx.fillRect(18, 18, 2, h-36); ctx.fillRect(18, h-20, w-36, 2);
        ctx.strokeStyle = 'hsl(' + i*13 + ',65%,40%)'; ctx.lineWidth = 3;
        ctx.beginPath();
        for (let x = 21; x < w-18; x++) ctx.lineTo(x, h*(.5 + .35*Math.sin(x/38 + i/3)));
        ctx.stroke();
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        inputBytes += blob.size;
        transfer.items.add(new File([blob], 'graph-' + i + '.png', {type:'image/png'}));
    }
    el('tabCollage').click();
    change('mcSize', size.join('x'));
    el('mcFiles').files = transfer.files;
    el('mcFiles').dispatchEvent(new Event('change', {bubbles:true}));
    await waitIdle();
    await document.fonts.ready; await frame(); await frame();
    check(el('mcView').querySelectorAll('image').length === count, 'Incomplete import');
    check(el('mcSize').value === size.join('x'), 'Unexpected page format');
    const results = {};
    const sampleUI = async (name, warmup, samples, action, verify) => {
        const times = [];
        for (let i = 0; i < warmup + samples; i++) {
            await frame();
            const start = performance.now();
            action(i);
            void document.body.offsetHeight;
            if (i >= warmup) times.push(performance.now() - start);
            verify(i);
        }
        results[name] = {warmup, times};
    };
    await sampleUI('select_panel', count, 3*count, i => {
        const index = (i+1)%count;
        el('mcView').querySelector('[data-panel="' + index + '"]')
            .dispatchEvent(new MouseEvent('click', {bubbles:true}));
    }, i => check(el('mcView').querySelector('[aria-pressed="true"]').dataset.panel ===
                  String((i+1)%count), 'Panel selection failed'));
    await sampleUI('mode_roundtrip', 4, 20, () => {
        el('tabOrigin').click(); el('tabCollage').click();
    }, () => check(!el('collage').hidden && el('mcView').querySelectorAll('image').length === count,
                   'Mode switch lost pictures'));
    const caption = i => 'T' + String(i).padStart(2,'0');
    await sampleUI('edit_caption', 8, 40, i => change('mcCaption', caption(i)),
        i => check(el('mcView').textContent.includes(caption(i)), 'Caption did not render'));
    await sampleUI('edit_font_pt', 8, 40, i => change('mcPt', 9+i%2),
        i => check(el('mcPt').valueAsNumber === 9+i%2 && !el('mcSvg').disabled, 'Font edit failed'));

    // Capture the very same blob the download anchor would send to disk.
    const urls = new Map(), create = URL.createObjectURL.bind(URL);
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    let output, encodes = 0;
    HTMLCanvasElement.prototype.toBlob = function(...args) {
        encodes++;
        return toBlob.apply(this, args);
    };
    URL.createObjectURL = obj => {
        const url = create(obj);
        if (obj.type.startsWith('image/svg+xml')) urls.set(url, obj);
        return url;
    };
    HTMLAnchorElement.prototype.click = function() {
        output = urls.get(this.href);
        urls.delete(this.href);
        URL.revokeObjectURL(this.href);
    };
    async function sampleSVG(name, warmup, samples, edit) {
        const times = [], canvasEncodes = [];
        for (let i = 0; i < warmup + samples; i++) {
            if (edit) change('mcCaption', caption(i));
            await frame();
            encodes = 0; output = null;
            const start = performance.now();
            el('mcSvg').click();
            await waitIdle();
            const elapsed = performance.now() - start;
            check(output?.size, 'SVG download missing');
            const svg = new DOMParser().parseFromString(await output.text(), 'image/svg+xml');
            check(svg.querySelectorAll('image').length === count && !svg.querySelector('parsererror') &&
                  svg.documentElement.textContent.includes(el('mcCaption').value), 'Stale or invalid SVG');
            if (i >= warmup) {
                times.push(elapsed);
                canvasEncodes.push(encodes);
            }
        }
        results[name] = {warmup, times, canvasEncodes};
    }
    await sampleSVG('svg_first', 0, 1, false);
    await sampleSVG('svg_repeat', 2, 20, false);
    await sampleSVG('svg_after_caption', 2, 20, true);
    return {results, inputBytes};
}"""


def summarize(series):
    values = sorted(series['times'])
    result = {'samples': len(values), 'warmup': series['warmup'],
              'median_ms': round(median(values), 3),
              'p95_ms': round(values[math.ceil(.95 * len(values)) - 1], 3)}
    if 'canvasEncodes' in series:
        result['median_canvas_to_blob_calls'] = median(series['canvasEncodes'])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--html', type=Path, default=ROOT / 'Workbench.html')
    args = parser.parse_args()
    html = args.html.read_bytes()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        page = browser.new_page(viewport=VIEWPORT)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.context.set_offline(True)
        page.set_content(html.decode('utf-8'))
        start = perf_counter()
        data = page.evaluate(RUN, WORKLOAD)
        elapsed = perf_counter() - start
        if errors:
            raise RuntimeError(errors)
        report = {
            'benchmark': 'collage-v1', 'html_sha256': hashlib.sha256(html).hexdigest(),
            'browser': 'Chromium ' + browser.version, 'viewport': VIEWPORT,
            'elapsed_s': round(elapsed, 2),
            'workload': {**WORKLOAD, 'input_png_bytes': data['inputBytes']},
            'measurement': 'UI event + synchronous layout, no final paint. SVG click to idle, '
                           'no file I/O. Caption edits occur before SVG timing. Nearest-rank P95.',
            'results': {key: summarize(samples) for key, samples in data['results'].items()},
        }
        browser.close()
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
