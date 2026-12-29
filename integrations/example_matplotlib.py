"""Build a four-panel example with equal glyph sizes and unequal page margins."""
import argparse
from pathlib import Path

import numpy as np
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure

from matplotlib_ofc import save_collage


def zero_ink_height(ax):
    """Measure only the isolated '0' x tick on our white-background example."""
    canvas = ax.figure.canvas
    canvas.draw()
    zero = ax.get_xticklabels()[0]
    assert zero.get_text() == '0'
    bbox = zero.get_window_extent(canvas.get_renderer())
    pixels = np.asarray(canvas.buffer_rgba())
    height = pixels.shape[0]
    patch = pixels[height-int(bbox.y1):height-int(bbox.y0), int(bbox.x0):int(bbox.x1), :3]
    return int((patch < 225).any(axis=(1, 2)).sum())


def example(path):
    t = np.linspace(0, 8, 600)
    examples = [
        ('正弦波', '#00787a', np.sin(t*np.pi/2), (225, 55, 65, 176)),
        ('指数衰减', '#c05521', np.exp(-t/2.4), (300, 116, 180, 196)),
        ('高斯脉冲', '#235c93', np.exp(-0.5*((t-4)/1.25)**2), (245, 36, 70, 205)),
        ('阻尼振荡', '#855097', np.cos(t*np.pi)*np.exp(-t/4), (258, 80, 120, 178)),
    ]
    axes, captions = [], []
    for i, (title, color, signal, (left, top, right, bottom)) in enumerate(examples):
        width, height = left+1080+right, top+648+bottom
        fig = Figure(figsize=(width/300, height/300), dpi=300, facecolor='white', layout='none')
        FigureCanvasAgg(fig)
        ax = fig.add_axes([left/width, bottom/height, 1080/width, 648/height])
        ax.plot(t, signal, color=color, lw=2)
        ax.set_xticks([0, 2, 4, 6, 8])
        ax.set_yticks([-1, -0.5, 0, 0.5, 1] if i in (0, 3) else [0, 0.25, 0.5, 0.75, 1])
        ax.set_xlim(0, 8)
        ax.set_ylim(-1.1 if i in (0, 3) else -0.05, 1.1)
        ax.set_xlabel('Time (s)', fontsize=12)
        ax.set_ylabel('Signal (a.u.)', fontsize=12)
        ax.tick_params(labelsize=11)
        ax.grid(color='#dce4e8', linewidth=0.6)
        ax.set_axisbelow(True)
        axes.append(ax)
        captions.append(title)
    return save_collage(path, axes, captions=captions, text_px=[zero_ink_height(a) for a in axes])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='New local JSON file')
    print(example(parser.parse_args().output))
