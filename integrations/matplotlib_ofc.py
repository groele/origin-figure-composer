"""Export live Matplotlib figures and their calibrated axes to Origin Figure Composer."""
import base64
from io import BytesIO
from itertools import islice
import json
import math
from numbers import Real
from pathlib import Path
import re
import string
import struct
import warnings

from matplotlib.axes import Axes
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure


class _PNG(BytesIO):
    """Stop the PNG encoder at the remaining project budget."""
    def __init__(self, budget):
        super().__init__()
        self.budget = budget

    def write(self, data):
        if self.tell() + len(data) > self.budget:
            raise ValueError("PNG images exceed 32 MiB in total")
        return super().write(data)


def _items(values, name, count=None):
    if isinstance(values, (str, bytes, dict, set, frozenset)):
        raise ValueError(f"{name} must be an ordered sequence")
    try:
        items = list(islice(values, 27 if count is None else count + 1))
    except TypeError as exc:
        raise ValueError(f"{name} must be iterable") from exc
    if count is not None and len(items) != count:
        raise ValueError(f"{name} must have one entry per axes")
    return items


def _warn_overflow(ax, renderer, width, height, panel):
    # A correct plot rectangle does not imply that its tick labels fit.
    # Use decoration extents, allowing for subpixel raster rounding.
    outer = ax.get_tightbbox(renderer)
    if outer is None:
        return
    excess = (("左", -outer.x0), ("右", outer.x1-width),
              ("上", outer.y1-height), ("下", -outer.y0))
    over = [f"{side}侧约 {math.ceil(distance)} px" for side, distance in excess if distance > 1]
    if over:
        warnings.warn(f"面板 {panel} 的文字或图例可能超出画布（{'、'.join(over)}）。"
                      "请检查源图留白后再导出。", UserWarning, stacklevel=4)


def _render(ax, size, budget, panel):
    fig = ax.figure
    previous, dirty, callback = fig.canvas, fig.stale, fig.stale_callback
    # Constructing a temporary Agg canvas updates the original DPI used by
    # HiDPI GUI backends. Restore it even when drawing or encoding fails.
    original_dpi = getattr(fig, "_original_dpi", fig.dpi)
    try:
        fig.stale_callback = None  # avoid scheduling an interactive redraw
        canvas = FigureCanvasAgg(fig)
        with _PNG(budget) as png:
            # print_png draws once. In particular, do not call savefig with
            # tight bounding boxes or redraw constrained layouts to measure.
            with canvas.callbacks.blocked(signal="draw_event"):
                canvas.print_png(png)
            width, height = struct.unpack_from(">II", png.getbuffer(), 16)
            if (width, height) != size:
                raise ValueError("figure size changed during export")
            box = ax.get_window_extent(canvas.renderer)
            x, y, w, h = map(float, (box.x0, height - box.y1, box.width, box.height))
            if not (x >= 0 and y >= 0 and w >= 2 and h >= 2 and
                    x + w <= width and y + h <= height):
                raise ValueError("axes must be inside the PNG and at least 2 pixels on each side")
            _warn_overflow(ax, canvas.renderer, width, height, panel)
            encoded = base64.b64encode(png.getbuffer()).decode("ascii")
            return dict(x=x, y=y, w=w, h=h), "data:image/png;base64," + encoded, png.tell()
    finally:
        fig.set_canvas(previous)
        fig._original_dpi = original_dpi
        fig.stale = dirty
        fig.stale_callback = callback


def save_collage(path, axes, *, columns=2, captions=None, text_px=None, mode="width"):
    """Create one new OFC-collage-2 JSON file and return its Path.

    Pass one visible rectilinear Axes per distinct Figure, in reading order.
    The entire canvas is included, even other panels and annotations. Optional
    text_px values measure the same glyph's ink height at the current DPI.
    Standard draw-time effects such as constrained layout may update positions.
    """
    target = Path(path)
    if target.suffix.lower() != ".json" or ":" in target.name:
        raise ValueError("choose a new .json file")
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    if type(columns) is not int or not 1 <= columns <= 8:
        raise ValueError("columns must be an integer from 1 to 8")
    if not isinstance(mode, str) or mode not in ("width", "height", "text", "off"):
        raise ValueError("mode must be width, height, text or off")
    axes = [axes] if isinstance(axes, Axes) else _items(axes, "axes")
    n = len(axes)
    if not 1 <= n <= 26 or n > columns * 8:
        raise ValueError("use 1 to 26 axes fitting in at most 8 rows")
    columns = min(columns, n)
    captions = [""] * n if captions is None else _items(captions, "captions", n)
    text_px = [None] * n if text_px is None else _items(text_px, "text_px", n)
    sizes, seen, pixels = [], set(), 0
    for ax, title, px in zip(axes, captions, text_px):
        if (not isinstance(ax, Axes) or ax.name != "rectilinear" or not ax.get_visible()
                or not ax.axison or not isinstance(ax.figure, Figure) or ax not in ax.figure.axes):
            raise ValueError("expected a visible rectilinear Axes attached to a Figure")
        fig = ax.figure
        if id(fig) in seen:
            raise ValueError("each Axes must belong to a different Figure")
        seen.add(id(fig))
        if not all(math.isfinite(v) and v >= 2 for v in fig.bbox.size):
            raise ValueError("invalid figure size")
        width, height = map(int, fig.bbox.size)
        pixels += width * height
        if max(width, height) > 16384 or width * height > 32000000 or pixels > 96000000:
            raise ValueError("PNG limit: 16384 per side, 32 MP each and 96 MP total")
        sizes.append((width, height))
        if (not isinstance(title, str) or len(title) > 60
                or re.search(r"[\x00-\x1f\ud800-\udfff\ufffe\uffff]", title)
                or len(title.encode("utf-16-le")) > 120):
            raise ValueError("each caption must be one line of at most 60 UTF-16 units")
        if px is None and mode != "text":
            continue
        if isinstance(px, bool) or not isinstance(px, Real) or not 1 <= px <= height:
            raise ValueError("text_px must measure 1 pixel to the full image height")

    cells = string.ascii_uppercase[:n].ljust(math.ceil(n / columns) * columns, ".")
    pattern = "/".join(cells[i:i + columns] for i in range(0, n, columns))
    plan = dict(width=180, height=136, margin=7, gap=4, pt=10, dpi=300, labels="lower",
                theme="light", pattern=pattern, axisMode=mode, slots=[])
    budget = 32 * 1024 ** 2
    for i, ax in enumerate(axes):
        axis, src, used = _render(ax, sizes[i], budget, string.ascii_uppercase[i])
        budget -= used
        if text_px[i] is not None:
            axis["textPx"] = float(text_px[i])
        photo = dict(name=f"figure-{i+1}.png", src=src)
        plan["slots"].append(dict(fit="contain", x=50, y=50, caption=captions[i], axis=axis, photo=photo))

    stream = target.open("x", encoding="utf-8")
    try:
        with stream:
            json.dump({"format": "OFC-collage-2", "plan": plan}, stream, separators=(",", ":"), allow_nan=False)
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    return target
