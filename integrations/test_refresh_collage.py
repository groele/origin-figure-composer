"""Offline, standard-library tests of the Origin-to-workbench refresh path."""
import base64
import copy
import json
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zlib

import refresh_collage as tool


def png(w=16, h=12, value=0, pixels=None):
    def chunk(tag, data):
        return struct.pack(">I", len(data))+tag+data+struct.pack(">I", zlib.crc32(tag+data))
    data = pixels if pixels is not None else (b"\0" + bytes([value])*(3*w))*h
    payload = zlib.compress(data)
    header = struct.pack(">II5B", w, h, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", payload[:2])
            + chunk(b"IDAT", payload[2:]) + chunk(b"IEND", b""))


def slot(name, value=0, *, axis=False, fit="contain"):
    src = "data:image/png;base64," + base64.b64encode(png(value=value)).decode()
    out = dict(fit=fit, x=20, y=79, caption="原图注 " + str(value),
               photo=dict(name=name, src=src) if name else None)
    if axis:
        out["axis"] = dict(x=1, y=2, w=11, h=8, textPx=4)
    return out


def project(pattern, slots):
    plan = dict(width=180, height=135, gap=4, margin=6, pattern=pattern, labels="upper",
                pt=11, theme="dark", dpi=600, slots=slots)
    v2 = any("axis" in s for s in slots)
    if v2:
        plan["axisMode"] = "height"
    return dict(format="OFC-collage-2" if v2 else "OFC-collage-1", plan=plan)


class RefreshTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        folder = Path(temp.name)
        self.old, self.fresh, self.output = (folder / n for n in ("论文.json", "origin-collage.json", "更新.json"))
        self.a = project("ZZQ/ZZC", [
            slot("G2.png", 22, axis=True), slot(None), slot("G1.png", 11, axis=True),
            slot("G1.png", 99, axis=True, fit="cover"), slot(None)
        ])
        self.b = project("AB", [slot("G1.png", 31), slot("G2.png", 42, axis=True)])
        self.b["plan"]["slots"][1]["axis"] = dict(x=.25, y=1, w=14, h=10)
        self.save()

    def save(self):
        self.old.write_text(json.dumps(self.a), encoding="utf-8-sig")
        self.fresh.write_text(json.dumps(self.b), encoding="utf-8")

    def reject(self, a, b):
        self.a, self.b = a, b
        self.save()
        with self.assertRaises(ValueError):
            tool.refresh(self.old, self.fresh, self.output)
        self.assertFalse(self.output.exists())

    def test_exact_matching_spans_empty_slots_and_private_spares(self):
        before = [p.read_bytes() for p in (self.old, self.fresh)]
        self.assertEqual(tool.refresh(self.old, self.fresh, self.output), ({"Z":"G2.png", "C":"G1.png"}, 1))
        expected = copy.deepcopy(self.a)
        data = expected["plan"]
        data["axisMode"] = "off"
        first, second = self.b["plan"]["slots"]
        data["slots"][0].update(photo=second["photo"], axis=second["axis"])
        data["slots"][2]["photo"] = first["photo"]
        del data["slots"][2]["axis"]
        self.assertEqual(json.loads(self.output.read_bytes()), expected)
        self.assertEqual([p.read_bytes() for p in (self.old, self.fresh)], before)
        tool.read(self.output, False)

    def test_no_stale_calibration_after_replacement_same_dimensions(self):
        self.a = project("AB", self.a["plan"]["slots"][::2][:2])
        self.b = project("A/B", [slot("G1.png"), slot("G2.png")])
        self.save()
        tool.refresh(self.old, self.fresh, self.output)
        result = json.loads(self.output.read_bytes())
        self.assertEqual(result["format"], "OFC-collage-1")
        self.assertNotIn("axisMode", result["plan"])
        self.assertTrue(all("axis" not in s for s in result["plan"]["slots"]))

    def test_v1_accepts_new_calibration(self):
        self.a = project("AB", [slot("G2.png"), slot("G1.png")])
        self.save()
        tool.refresh(self.old, self.fresh, self.output)
        result = json.loads(self.output.read_bytes())
        self.assertEqual(result["format"], "OFC-collage-2")
        self.assertEqual(result["plan"]["axisMode"], "off")
        self.assertNotIn("textPx", result["plan"]["slots"][0]["axis"])

    def test_mismatches_ambiguous_names_hidden_or_cropped_input(self):
        a, b = self.a, self.b
        for name in ("g1.png", "G1.PNG", "G_1.png", "G2.png", "g2.png", "1.png", "../G1.png", "A"*14+".png"):
            self.reject(a, project("AB", [slot(name), slot("G2.png")]))
        for items in ([slot("G1.png")], [slot("G1.png"), slot(None)], [slot("G1.png"), slot("G2.png"), slot("G3.png")]):
            self.reject(a, project("ABC"[:len(items)], items))
        self.reject(a, project("A", b["plan"]["slots"]))
        for order in (0,1):
            pair = [copy.deepcopy(a), copy.deepcopy(b)]
            pair[order]["plan"]["slots"][0]["fit"] = "cover"
            self.reject(*pair)
        self.reject(project("AB", [slot("G1.png"), slot("g1.png")]), b)

    def test_invalid_header_axis_layout_and_version(self):
        a, b = self.a, self.b
        for value in ({"axis":{"x":0, "y":1, "w":17, "h":10}}, {"x":True}, {"caption":"a\nb"}):
            bad = copy.deepcopy(b)
            bad["plan"]["slots"][0].update(value)
            self.reject(a, bad)
        for pattern in ("", "AX/XA", "AB/", "AC/.A"):
            bad = copy.deepcopy(b)
            bad["plan"]["pattern"] = pattern
            self.reject(a, bad)
        self.reject(a, {**b, "format":"OFC-collage-1"})
        self.reject(a, {**b, "extra":"not a project"})
        bad = copy.deepcopy(b)
        del bad["plan"]["slots"][1]["axis"]
        self.reject(a, bad)
        self.reject(a, {**b, "plan":{**b["plan"], "gap":1e-24}})
        for image in (png()[:-1], png()[:-1]+b"q", png(pixels=b"x"), png(pixels=b"\0"*5000)):
            bad = copy.deepcopy(b)
            bad["plan"]["slots"][0]["photo"]["src"] = "data:image/png;base64,"+base64.b64encode(image).decode()
            self.reject(a, bad)
        self.assertEqual(tool.png_size(png(w=760, h=300)), (760,300))
        self.fresh.write_text('{"plan":{},"plan":{}}', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "重复"):
            tool.refresh(self.old, self.fresh)

    def test_combined_budget_rechecked_including_spares(self):
        large = png(25, 25)
        for s in self.b["plan"]["slots"]:
            s["photo"]["src"] = "data:image/png;base64," + base64.b64encode(large).decode()
        self.save()
        with patch.object(tool, "MAX_PIXELS", 1300):
            tool.read(self.old, False)
            tool.read(self.fresh, True)
            with self.assertRaisesRegex(ValueError, "合计"):
                tool.refresh(self.old, self.fresh, self.output)
        self.assertFalse(self.output.exists())

    def test_exclusive_write_and_partial_file_cleanup(self):
        for existing in (self.old, self.fresh):
            before = existing.read_bytes()
            with self.assertRaises(FileExistsError):
                tool.refresh(self.old, self.fresh, existing)
            self.assertEqual(existing.read_bytes(), before)
        original = Path.open
        def fail(p, mode, **kwargs):
            stream = original(p, mode, **kwargs)
            if mode == "xb":
                stream.write(b"partial")
                stream.write = lambda data: 0
            return stream
        with patch.object(Path, "open", fail), self.assertRaises(OSError):
            tool.refresh(self.old, self.fresh, self.output)
        self.assertFalse(self.output.exists())

    def test_preview_command_does_not_write(self):
        before = set(self.old.parent.iterdir())
        command = [sys.executable, "-B", "-S", tool.__file__, self.old, self.fresh, "--check"]
        completed = subprocess.run(command, check=True, capture_output=True, timeout=10)
        self.assertIn(b"G2.png", completed.stdout)
        self.assertEqual(before, set(self.old.parent.iterdir()))


if __name__ == "__main__":
    unittest.main()
