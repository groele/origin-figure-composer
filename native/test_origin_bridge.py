"""Offline tests for the graph-to-collage bridge. No Origin session is started."""
import base64
import contextlib
from importlib.util import find_spec
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

import origin_bridge as bridge


def png(w=2, h=2, extra=b"", rows=None):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    header = struct.pack(">2I5B", w, h, 8, 2, 0, 0, 0)
    # Oversized test files intentionally stop after the header.
    image = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
    if w * h > 32000000:
        return image
    return image + extra + chunk(b"IDAT", zlib.compress(rows or bytes((1 + 3 * w) * h))) + chunk(b"IEND", b"")


def sample(w=993, h=662, delta=0, closed=True, reverse=False, snap=int):
    # Model the four thin lines at 10% and 90% of an opaque page.
    bg, ink = (b"\xff"*3, b"\0"*3) if not reverse else (b"\0"*3, b"\xff"*3)
    x, right = snap(.1*w) + delta, snap(.9*w) + delta
    y, bottom = snap(.1*h), snap(.9*h)
    blank = b"\0" + bg*w
    side = b"\0" + bg*x + ink + bg*(right-x-1) + ink + bg*(w-right-1)
    border = b"\0" + bg*x + ink*(right-x+1) + bg*(w-right-1)
    rows = blank*y + (border if closed else side) + side*(bottom-y-1) + border + blank*(h-bottom-1)
    return png(w, h, rows=rows)


def layout(**changes):
    plan = dict(rows=1, cols=2, width=180, height=96, panels=[{"id": "G2"}, {"id": "G1"}])
    plan.update(changes)
    return json.dumps({"format": "OFC-plan-1", "plan": plan})


class Page:
    def __init__(self, name):
        self.name = name
        self.image = png()
        self.calls = []
        self.return_path = None
        self.after_save = None
        self.params = dict(width=1800, height=600, resx=600, resy=300)
        self.layer = dict(is3D=0, link=0, unit=1, left=10, top=10, width=80, height=80)
        self.layer.update({"x.label.pt": 8, "y.label.pt": 8})
        self.layer_count = 1

    def __len__(self):
        return self.layer_count

    def __getitem__(self, index):
        if index != 0:
            raise IndexError(index)
        class Layer:
            get_float = self.layer.__getitem__
        return Layer()

    def get_float(self, k):
        return self.params[k]

    def save_fig(self, path, *, type, replace, width):
        self.calls.append((Path(path), type, replace, width))
        Path(path).write_bytes(self.image)
        if self.after_save:
            self.after_save()
        return path if self.return_path is None else self.return_path


class Origin:
    def __init__(self, n=2):
        self.pages = {f"G{i}":Page(f"G{i}") for i in range(1, n + 1)}
        self.lookups = []
        self.messages = []
        self.selection = ""
        self.confirm = True
        self.scopes = []

    def graph_list(self, scope):
        self.scopes.append(scope)
        return list(self.pages.values())

    def find_graph(self, name):
        self.lookups.append(name)
        return self.pages.get(name)

    def file_dialog(self, pattern, prompt):
        return self.selection

    def messagebox(self, message, cancel=False):
        self.messages.append(message)
        return self.confirm if cancel else None


class BridgeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.layout = self.root / "研究 (1) & test.json"
        self.layout.write_text(layout(), encoding="utf-8-sig")
        self.op = Origin()
        self.op.path = lambda key: str(self.root) if key == "u" else None

    def export(self):
        return bridge.export_project(self.op, self.layout)

    def test_toolbar_routes(self):
        commands = Path(bridge.__file__).with_name("OFCBridge.ogs").read_text(encoding="ascii")
        folder = self.root / "研究 1#2" / "OriginFigureComposer"
        folder.mkdir(parents=True)
        page = folder / "Workbench.html"
        self.op.path = lambda key: str(folder.parent) if key == "u" else None
        with patch.dict(sys.modules, {"PyOrigin": object(), "originpro": self.op}), \
                patch("webbrowser.open", return_value=True) as launch, \
                contextlib.redirect_stdout(io.StringIO()):
            for name in ("Workbench", "Capture", "Collage", "Quick", "Diagnose", "Calibrate"):
                cmd = f'run -pyf "%YOriginFigureComposer\\origin_bridge.py" "{name.lower()}";'
                self.assertIn(f"[{name}]\n{cmd}", commands)
            bridge.main("workbench")
            bridge.main("other")
            launch.assert_not_called()
            self.assertFalse(self.op.lookups)
            page.write_text("test")
            bridge.main("workbench")
            launch.assert_called_once_with(page.as_uri(), new=2)
            bridge.main("collage")
            launch.assert_called_with(page.as_uri() + "#collage", new=2)
            self.assertFalse(self.op.lookups)

    def test_standalone_preserves_order_and_protects_existing_files(self):
        first = self.root / "origin-collage.json"
        first.write_bytes(b"preserve")
        # Ignore any unused input fields, particularly path-like ones.
        self.layout.write_text(layout(path="../outside.png", labels="none", gapX=12,
                                      panels=[{"id": "G2", "file": "../outside.png"}, {"id": "G1"}]),
                               encoding="utf-8-sig")
        original = self.layout.read_bytes()
        self.op.pages["G2"].image = png(3, 2)
        result = self.export()
        self.assertEqual(result, self.root / "origin-collage-2.json")
        self.assertEqual(first.read_bytes(), b"preserve")
        self.assertEqual(self.layout.read_bytes(), original)
        doc = json.loads(result.read_text("utf-8"))
        self.assertEqual(doc["format"], "OFC-collage-1")
        plan = doc["plan"]
        self.assertEqual(plan["pattern"], "AB")
        self.assertEqual((plan["width"], plan["height"], plan["gap"], plan["margin"]), (180, 96, 4, 4))
        self.assertEqual((plan["pt"], plan["dpi"], plan["labels"], plan["theme"]), (9, 300, "lower", "light"))
        self.assertEqual(self.op.lookups, ["G2", "G1"])
        self.assertEqual(len(plan["slots"]), 2)
        for i, name in enumerate(self.op.lookups):
            page, slot = self.op.pages[name], plan["slots"][i]
            path, kind, replace, width = page.calls[0]
            self.assertEqual((kind, replace, width), ("png", False, 993))
            self.assertTrue(path.is_absolute())
            self.assertEqual(path.name, f"panel{i+1}.png")
            self.assertFalse(path.parent.exists())
            self.assertEqual(slot["photo"]["name"], name + ".png")
            prefix, payload = slot["photo"]["src"].split(",", 1)
            self.assertEqual(prefix, "data:image/png;base64")
            self.assertEqual(base64.b64decode(payload, validate=True), page.image)
            self.assertEqual((slot["fit"], slot["x"], slot["y"], slot["caption"]), ("contain", 50, 50, ""))
        self.assertNotIn("outside", json.dumps(doc))

    def test_geometry(self):
        for rows, cols, width, height in [(1, 1, 1000, 1000), (3, 2, 165.5, 96.2),
                                         (8, 3, 26, 26), (3, 8, 26, 26), (5, 5, 26, 26)]:
            n = rows * cols
            self.op = Origin(n)
            self.layout.write_text(layout(rows=rows, cols=cols, width=width, height=height,
                                          panels=[{"id": k} for k in self.op.pages]), encoding="utf-8")
            plan = json.loads(self.export().read_text("utf-8"))["plan"]
            lines = plan["pattern"].split("/")
            self.assertEqual([len(line) for line in lines], [cols] * rows)
            self.assertEqual("".join(lines), "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[:n])
            self.assertEqual((plan["width"], plan["height"]), (width, height))
            self.assertGreaterEqual(width - (cols + 1) * plan["gap"], width / 2)
            self.assertGreaterEqual(height - (rows + 1) * plan["gap"], height / 2)
            if width == 26:
                self.assertEqual(plan["labels"], "none")

    def test_invalid_input_stops_before_graph_lookup(self):
        payloads = [
            "", "{", "[]", "null", '{"format": "OFC-collage-1","plan": {}}',
            '{"plan": {},"plan": {}}', layout() + " " * 100000,
            layout(cols=True), layout(rows=0), layout(rows=2), layout(cols=9),
            layout(width=25.9), layout(height=1000.1), layout(width=float("nan")),
            layout(width=float("inf")), layout(height=True), layout(panels=None),
            layout(rows=4, cols=7, panels=[{"id": f"G{k}"} for k in range(28)]),
        ]
        for name in ("g2", "1", "a" * 14, "", " ", "G\n", "x;quit", "../G", "G_2", None, 3):
            payloads.append(layout(panels=[{"id": "G2"}, {"id": name}]))
        for payload in payloads:
            self.layout.write_text(payload, encoding="utf-8")
            with self.assertRaises(ValueError):
                self.export()
        self.assertFalse(self.op.lookups)
        self.assertEqual(list(self.root.iterdir()), [self.layout])

    def test_preflight_all_names_before_export(self):
        for wrong in (None, Page("g1"), Page("G11")):
            self.op.pages["G1"] = wrong
            with self.assertRaises(ValueError):
                self.export()
            self.assertFalse(self.op.pages["G2"].calls)

    def test_refuse_wrong_path_or_changed_graph(self):
        for result in ("", "panel2.png", str(self.layout)):
            self.op.pages["G1"].return_path = result
            with self.assertRaises(ValueError):
                self.export()
            self.assertFalse(self.op.pages["G1"].calls[-1][0].parent.exists())
        self.op = Origin()
        self.op.pages["G1"].after_save = lambda: setattr(self.op.pages["G2"], "name", "Changed")
        with self.assertRaises(ValueError):
            self.export()
        self.assertEqual(list(self.root.iterdir()), [self.layout])

    def test_media_checks(self):
        for image in [b"", b"not an image", png()[:-1], png()[:-1] + b"x", png(16385, 1),
                      png(4001, 8000), png(extra=struct.pack(">I4sI", 0, b"acTL", zlib.crc32(b"acTL")))]:
            self.op.pages["G1"].image = image
            with self.assertRaises(ValueError):
                self.export()
        self.op = Origin()
        with patch.object(bridge, "MAX_BYTES", 2 * len(png()) - 1), self.assertRaisesRegex(ValueError, "MiB"):
            self.export()
        with patch.object(bridge, "TOTAL_PIXELS", 7), self.assertRaisesRegex(ValueError, "9600"):
            self.export()
        self.assertEqual(list(self.root.iterdir()), [self.layout])

    def test_incomplete_write_removed(self):
        with patch.object(bridge.json, "dump", side_effect=OSError("disk full")), self.assertRaises(OSError):
            self.export()
        self.assertEqual(list(self.root.iterdir()), [self.layout])

    def test_host_guard_cancel_and_messages(self):
        with contextlib.redirect_stdout(io.StringIO()):
            with patch.dict(sys.modules, {"PyOrigin": None, "originpro": self.op}):
                self.op.selection = str(self.layout)
                bridge.main()
                self.assertFalse(self.op.lookups)
            with patch.dict(sys.modules, {"PyOrigin": object(), "originpro": self.op}):
                self.op.selection = ""
                bridge.main()
                self.assertFalse(self.op.lookups)
                self.assertFalse(self.op.messages)
                self.op.selection = str(self.layout)
                bridge.main()
                self.assertIn("origin-collage.json", self.op.messages[-1])
                self.layout.write_bytes(b"bad json")
                bridge.main()
                self.assertIn("失败", self.op.messages[-1])

    def calibrated(self):
        with contextlib.redirect_stdout(io.StringIO()):
            path = bridge.export_project(self.op, self.layout, calibrate=True)
        return json.loads(path.read_bytes())

    @unittest.skipUnless(find_spec("PIL"), "Pillow required for optional pixel verification")
    def test_calibrated_frames_preserve_original_and_exclude_unverified(self):
        self.op.pages["G2"].image = sample()
        self.op.pages["G1"].image = sample(reverse=True, snap=round)
        doc = self.calibrated()
        self.assertEqual(doc["format"], "OFC-collage-2")
        self.assertEqual(doc["plan"]["axisMode"], "off")
        for name, slot in zip(("G2", "G1"), doc["plan"]["slots"]):
            self.assertEqual(slot["axis"], {"x":99.3, "y":66.2, "w":794.4, "h":529.6})
            self.assertEqual(base64.b64decode(slot["photo"]["src"].split(",")[1]), self.op.pages[name].image)
        for image in (sample(delta=9), sample(closed=False), sample(h=620), sample(w=996), png(993, 662)):
            self.op.pages["G1"].image = image
            slots = self.calibrated()["plan"]["slots"]
            self.assertIn("axis", slots[0])
            self.assertNotIn("axis", slots[1])
        # v1 path bypasses the getter entirely, even when the image would pass.
        with patch.object(bridge, "_frame", side_effect=AssertionError("called")):
            self.assertEqual(json.loads(self.export().read_bytes())["format"], "OFC-collage-1")

    def test_calibration_unavailable_falls_back_to_v1(self):
        self.op.pages["G2"].layer_count = 2
        page = self.op.pages["G1"]
        page.image = sample()
        def fallback():
            doc = self.calibrated()
            self.assertEqual(doc["format"], "OFC-collage-1")
            self.assertNotIn("axisMode", doc["plan"])
            self.assertNotIn("axis", doc["plan"]["slots"][1])
        with patch.dict(sys.modules, {"PIL": None}):
            fallback()
        for values in ({"unit":2}, {"left":0}, {"width":99}, {"is3D":1}, {"link":1}, {"top":float("nan")}):
            with patch.dict(page.layer, values), patch.object(bridge, "_verify_frame", side_effect=AssertionError):
                fallback()
        page.layer_count = 2
        fallback()
        page.layer_count = 1
        with patch.dict(page.params, {"resy":0}):
            fallback()
        page.after_save = lambda: page.layer.update(left=11)
        fallback()

    def test_quick_confirm_scope_order_output_and_open_failure(self):
        self.op.pages["G3"] = Page("G3")
        destination = self.root / "OriginFigureProjects"
        with patch.dict(sys.modules, {"PyOrigin": object(), "originpro": self.op}), \
                patch("webbrowser.open", return_value=False) as launch, contextlib.redirect_stdout(io.StringIO()):
            self.op.confirm = False
            bridge.main("quick")
            self.assertFalse(destination.exists())
            self.assertTrue(all(not p.calls for p in self.op.pages.values()))
            launch.assert_not_called()
            self.op.confirm = True
            workbench = self.root / "OriginFigureComposer" / "Workbench.html"
            workbench.parent.mkdir()
            workbench.write_bytes(b"placeholder")
            bridge.main("quick")
            launch.assert_called_once_with(workbench.as_uri() + "#collage", new=2)
            self.assertIn("手动打开", self.op.messages[-1])
            result = destination / "origin-collage.json"
            doc = json.loads(result.read_bytes())
            self.assertEqual(doc["plan"]["pattern"], "AB/C.")
            self.assertEqual([s["photo"]["name"] for s in doc["plan"]["slots"]],
                             ["G1.png", "G2.png", "G3.png"])
            self.assertEqual(self.op.scopes, ["o", "o"])
            self.assertFalse(self.op.lookups)
            self.op.selection = str(self.layout)
            bridge.main("calibrate")
            self.assertIn("预标定 0", self.op.messages[-1])
            self.assertTrue((self.root / "origin-collage.json").exists())

    def test_quick_invalid_graph_list_stops_before_prompt(self):
        for count in (0, 27):
            with self.assertRaises(ValueError):
                bridge._quick(Origin(count))
        self.op.pages["G1"].name = "wrong;name"
        with self.assertRaises(ValueError):
            bridge._quick(self.op)
        self.assertFalse(self.op.messages)

    def test_diagnostics_is_read_only_and_excludes_names(self):
        self.op.pages["G1"].layer["x.label.pt"] = 11
        del self.op.pages["G2"].layer["y.label.pt"]
        self.op.org_ver = lambda: 10.25
        report = io.StringIO()
        with patch.dict(sys.modules, {"PyOrigin": object(), "originpro": self.op}), \
                patch("webbrowser.open") as launch, contextlib.redirect_stdout(report):
            bridge.main("diagnose")
            launch.assert_not_called()
        self.assertIn("Origin 10.25", self.op.messages[-1])
        self.assertIn("8 到 11 pt", self.op.messages[-1])
        self.assertIn("1 项字号", self.op.messages[-1])
        self.assertNotIn("G1", report.getvalue())
        self.assertNotIn(str(self.root), report.getvalue())
        self.assertTrue(all(not p.calls for p in self.op.pages.values()))
        self.assertFalse(self.op.lookups)
        self.assertEqual([self.layout], list(self.root.iterdir()))


if __name__ == "__main__":
    unittest.main()
