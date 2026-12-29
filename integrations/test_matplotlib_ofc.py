"""Offline checks of the public Matplotlib exporter and its portable JSON."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

_config = TemporaryDirectory(prefix="ofc-mpl-")
with patch.dict(os.environ, MPLBACKEND="Agg", MPLCONFIGDIR=_config.name):
    import matplotlib as mpl
    from matplotlib.artist import Artist
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.figure import Figure
    from PIL import Image

    from matplotlib_ofc import save_collage


def tearDownModule():
    _config.cleanup()


def plot(dpi=100, size=(4, 3), position=(.125, .2, .6875, .625)):
    fig = Figure(figsize=size, dpi=dpi, facecolor="#efeadd")
    ax = fig.add_axes(position, facecolor="#dae6fa")
    ax.plot([0, 1], [0, 1])
    return ax


class CollageExport(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "曲线 & plots.json"

    def export(self, axes, **options):
        result = save_collage(self.path, axes, **options)
        self.assertIsInstance(result, Path)
        self.assertEqual(result, self.path)
        data = json.loads(result.read_text(encoding="utf-8"))
        self.assertEqual(data["format"], "OFC-collage-2")
        return data["plan"]

    def test_full_images_and_subpixel_frames(self):
        axes = [plot(), plot(120, (4, 2.5), (.15, .1, .75, .75)),
                plot(150, (3, 2), (.2, .2, .65, .7))]
        FigureCanvasAgg(axes[1].figure)  # exercise both an existing Agg and a plain canvas
        canvases = [ax.figure.canvas for ax in axes]
        captions = ["相位 <A> & B", "Panel 2", "Δ"]
        heights = [11.5, 15, 17]
        with mpl.rc_context({"savefig.bbox": "tight", "savefig.dpi": 36}):
            plan = self.export(iter(axes), captions=captions, text_px=heights, mode="text")
        self.assertEqual((plan["pattern"], plan["axisMode"]), ("AB/C.", "text"))
        self.assertEqual(len(plan["slots"]), 3)
        # Reference rectangles are calculated from figure inches and normalized
        # bounds, independently of renderer extents. The JSON origin is top left.
        expected = [((400, 300), (50, 52.5, 275, 187.5)),
                    ((480, 300), (72, 45, 360, 225)),
                    ((450, 300), (90, 30, 292.5, 210))]
        for i, slot in enumerate(plan["slots"]):
            self.assertIs(axes[i].figure.canvas, canvases[i])
            self.assertEqual(axes[i].figure.dpi, (100, 120, 150)[i])
            self.assertEqual((slot["caption"], slot["fit"]), (captions[i], "contain"))
            self.assertEqual(slot["axis"]["textPx"], heights[i])
            size, rectangle = expected[i]
            for key, value in zip("xywh", rectangle):
                self.assertAlmostEqual(slot["axis"][key], value)
            prefix, encoded = slot["photo"]["src"].split(",", 1)
            self.assertEqual(prefix, "data:image/png;base64")
            with Image.open(BytesIO(base64.b64decode(encoded, validate=True))) as image:
                self.assertEqual((image.format, image.size), ("PNG", size))
                self.assertEqual(image.getpixel((1, 1))[:3], (239, 234, 221))
                x, y, w, h = rectangle
                self.assertEqual(image.getpixel((int(x+w/4), int(y+h/4)))[:3], (218, 230, 250))

    def test_aspect_adjustment_and_defaults(self):
        ax = plot(position=(.125, .2, .75, .6))
        ax.set_aspect("equal", adjustable="box", anchor="C")
        # Equal x/y spans shrink a 300 × 180 rectangle to a centred square.
        plan = self.export(ax)
        self.assertEqual((plan["pattern"], plan["axisMode"]), ("A", "width"))
        slot, = plan["slots"]
        self.assertEqual(slot["caption"], "")
        self.assertNotIn("textPx", slot["axis"])
        for key, value in zip("xywh", (110, 60, 180, 180)):
            self.assertAlmostEqual(slot["axis"][key], value)

    def test_grid_limits(self):
        axes = [plot(60, (1, 1)) for _ in range(27)]
        for ax in axes:
            ax.set_xticks([])
            ax.set_yticks([])
        self.reject(axes[:9], columns=1)
        self.reject(axes, columns=8)
        plan = self.export(axes[:26], columns=8, mode="height")
        self.assertEqual(plan["pattern"], "ABCDEFGH/IJKLMNOP/QRSTUVWX/YZ......")
        self.assertEqual(plan["axisMode"], "height")
        self.assertEqual(len(plan["slots"]), 26)

    def reject(self, axes, **options):
        with self.assertRaises(ValueError):
            save_collage(self.path, axes, **options)
        self.assertFalse(self.path.exists())

    def test_bad_axes_and_options(self):
        ax = plot()
        other = ax.figure.add_axes((.8, .7, .15, .2))
        polar = Figure().add_subplot(projection="polar")
        for bad in ([], [None], [ax, ax], [ax, other], [polar]):
            self.reject(bad)
        for key, values in {
            "columns": (False, 0, 9, 1.5),
            "mode": ("stretch", "text"),
            "captions": (["x", "y"], [None], ["line\nbreak"], ["🔬"*31]),
            "text_px": ([True], [0], [301], [float("inf")], [float("nan")], [12, 13]),
        }.items():
            for value in values:
                with self.subTest(key=key, value=value):
                    self.reject([ax], **{key: value})
        self.reject([ax, plot()], mode="text", text_px=[10, None])
        plan = self.export([ax, plot()], mode="off", text_px=[10, None])
        self.assertEqual(plan["axisMode"], "off")
        self.assertNotIn("textPx", plan["slots"][1]["axis"])

    def test_outer_label_clipping_warns_without_truncating_the_project(self):
        ax = plot(position=(.02, .2, .7, .6))
        ax.set_ylabel("Amplitude")
        with self.assertWarnsRegex(UserWarning, "面板 B .*左侧"):
            plan = self.export([plot(), ax])
        self.assertEqual(len(plan["slots"]), 2)

    def test_existing_destination_survives(self):
        self.path.write_bytes(b"previous project")
        with self.assertRaises(FileExistsError):
            save_collage(self.path, [plot()])
        self.assertEqual(self.path.read_bytes(), b"previous project")

    def test_failed_render_restores_canvas_and_leaves_no_partial_project(self):
        class BrokenArtist(Artist):
            def draw(self, renderer):
                raise RuntimeError("simulated drawing failure")

        axes = [plot(), plot()]
        axes[1].add_artist(BrokenArtist())
        canvases = [ax.figure.canvas for ax in axes]
        with self.assertRaises((RuntimeError, ValueError)):
            save_collage(self.path, axes)
        self.assertFalse(self.path.exists())
        for ax, canvas in zip(axes, canvases):
            self.assertIs(ax.figure.canvas, canvas)


if __name__ == "__main__":
    unittest.main()
