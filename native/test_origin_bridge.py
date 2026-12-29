"""Offline tests for the graph-to-collage bridge. No Origin session is started."""
import base64
import contextlib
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


def png(w=2, h=2, extra=b""):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    header = struct.pack(">2I5B", w, h, 8, 2, 0, 0, 0)
    # Oversized test files intentionally stop after the header.
    image = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
    if w * h > 32000000:
        return image
    return image + extra + chunk(b"IDAT", zlib.compress(bytes((1 + 3 * w) * h))) + chunk(b"IEND", b"")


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

    def find_graph(self, name):
        self.lookups.append(name)
        return self.pages.get(name)

    def file_dialog(self, pattern, prompt):
        return self.selection

    def messagebox(self, message):
        self.messages.append(message)


class BridgeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.layout = self.root / "研究 (1) & test.json"
        self.layout.write_text(layout(), encoding="utf-8-sig")
        self.op = Origin()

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
            for name in ("Workbench", "Capture", "Collage"):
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


if __name__ == "__main__":
    unittest.main()
