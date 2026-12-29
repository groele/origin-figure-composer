"""Optional offline test of automatic calibration against Matplotlib Agg axes.

Needs matplotlib, numpy, playwright and Chromium. No Origin session or fixtures.
"""
from io import BytesIO
import json
import math
import os
from pathlib import Path
import runpy
import shutil
from tempfile import TemporaryDirectory

import numpy as np
from playwright.sync_api import expect, sync_playwright


TOOLS = runpy.run_path(str(Path(__file__).resolve().with_name('collage-browser.py')))
# Figure size in inches, raster DPI, spine thickness in points, four-sided frame.
CASES = [
    ((6.5, 4), 120, 0.8, True),
    ((6.5, 4), 240, 1.0, False),
    ((4.5, 5), 164, 0.5, True),
    ((6, 4), 96, 0.8, False),
    ((7, 4.5), 72, 0.7, True),
    ((8, 5), 120, 0.6, False),
]
# Compare every edge and both dimensions. Two sampled pixels allow for
# antialiasing, quantized strokes and rounding back to source half-pixels.
LIMIT_SAMPLED_PX = 2.0


def plots():
    import matplotlib
    matplotlib.use('Agg')
    from matplotlib import pyplot as plt

    t = np.linspace(0, 4 * np.pi, 400)
    signal = 100000 * np.sin(t) * np.exp(-t / 10)
    for theme in ('default', 'dark_background'):
        with plt.style.context(theme, after_reset=True):
            for size, dpi, weight, closed in CASES:
                fig, ax = plt.subplots(figsize=size, dpi=dpi)
                try:
                    ax.grid(alpha=.4)
                    ax.plot(t, signal)
                    ax.set_xlabel('Sample')
                    ax.set_ylabel('Voltage (mV)')
                    for side, spine in ax.spines.items():
                        spine.set_linewidth(weight)
                        spine.set_visible(closed or side in ('left', 'bottom'))
                    image = BytesIO()
                    fig.canvas.print_png(image)
                    w, h = fig.canvas.get_width_height()
                    box = ax.get_window_extent()
                    # Agg display coordinates start at the bottom-left. The
                    # workbench stores distances from the *top* edge of the PNG.
                    edges = (box.x0, h - box.y1, box.x1, h - box.y0)
                    name = f"{theme}-{dpi}dpi-{'box' if closed else 'L'}.png"
                    yield TOOLS['file_payload'](name, 'image/png', image.getvalue()), (w, h, edges)
                finally:
                    plt.close(fig)


def measure(expected, axis):
    width, height, expected_edges = expected
    x, y, w, h = (axis[key] for key in ('x', 'y', 'w', 'h'))
    edges = (x, y, x + w, y + h)
    assert w >= 2 and h >= 2 and 0 <= x < x + w <= width and 0 <= y < y + h <= height
    assert all((value * 2).is_integer() for value in map(float, edges))

    # Browser mapping: source edge = (sample index + 0.5) * source / sample.
    # Agg already measures from pixel edges. For edge differences the half-pixel
    # terms cancel. Each dimension has its own scale after rounding the canvas.
    scale = min(1, 1200 / max(width, height))
    sx = math.floor(width * scale + .5) / width
    sy = math.floor(height * scale + .5) / height
    dx0, dy0, dx1, dy1 = (a - b for a, b in zip(edges, expected_edges))
    errors = (dx0, dy0, dx1, dy1, dx1 - dx0, dy1 - dy0)
    original = max(abs(error) for error in errors)
    sampled = max(abs(error * ratio) for error, ratio in zip(errors, (sx, sy) * 3))
    return original, sampled


def exercise(page, fixtures):
    page.click('#tabCollage')
    page.set_input_files('#mcFiles', [item for item, _ in fixtures])
    expect(page.locator('#mcView g[data-panel] image')).to_have_count(12)
    page.click('#mcAxisSetup')
    expect(page.locator('#axList button')).to_have_count(12)
    expect(page.locator('#axList button[data-marked=true]')).to_have_count(0)
    page.click('#axAll')
    expect(page.locator('#axApply')).to_be_enabled(timeout=20000)
    status = page.inner_text('#axMessage')
    page.click('#axApply')
    saved = json.loads(TOOLS['download'](page, 'mcSave'))
    slots = saved['plan']['slots']
    assert len(slots) == len(fixtures) == 12
    errors = []
    for slot, (item, expected) in zip(slots, fixtures):
        name = item['name']
        assert slot['photo']['name'] == name
        if not slot.get('axis'):
            print(f'{name}: missing candidate')
            continue
        original, sampled = measure(expected, slot['axis'])
        errors.append((original, sampled))
        print(f'{name}: max error {original:.3f} original px, {sampled:.3f} sampled px')
    passed = sum(sampled <= LIMIT_SAMPLED_PX for _, sampled in errors)
    print(f'Detected {len(errors)}/12. Within {LIMIT_SAMPLED_PX:.1f} sampled px: {passed}/12.')
    if errors:
        print(f'Maximum error {max(x for x, _ in errors):.3f} original px, '
              f'{max(y for _, y in errors):.3f} sampled px.')
    assert passed == 12, status
    assert saved['format'] == 'OFC-collage-2' and saved['plan']['axisMode'] == 'width'


def main():
    with TemporaryDirectory(prefix='ofc-mpl-') as cache:
        os.environ['MPLCONFIGDIR'] = cache
        fixtures = list(plots())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('OFC_CHROMIUM') or shutil.which('chromium'))
        page = browser.new_page(viewport={'width': 1440, 'height': 1024})
        page.context.set_offline(True)
        page.set_default_timeout(10000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content((TOOLS['ROOT'] / 'Workbench.html').read_text(encoding='utf-8'))
        # Count responses to prove the background path was used. The same
        # fixture must remain correct if the host has disabled Blob workers.
        page.evaluate('''() => {
          window.replies=0;
          window.Worker=class extends Worker{
            constructor(...args){ super(...args); this.addEventListener('message',()=>window.replies++); }
          };
        }''')
        exercise(page, fixtures)
        assert page.evaluate('window.replies') == 12
        page.click('#mcNew')
        page.evaluate('window.Worker=undefined')
        exercise(page, fixtures)
        print('Background worker and no-worker fallback passed.')
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
