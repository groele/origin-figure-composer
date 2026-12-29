"""Offline validation. No Origin process or project is used."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from compile_grid import compile_grid, unique_keys

HERE = Path(__file__).resolve().parent
BASE = json.loads((HERE / "grid.json").read_text("ascii"))


class GridTests(unittest.TestCase):
    def test_roundtrip(self):
        source = compile_grid(BASE)
        self.assertEqual(source, (HERE / "FigureGrid.c").read_text("ascii"))
        for item in ["#define OFC_W 42.0", "#define OFC_H 32.0", "keep:=1", "ogp:=[<new>]",
                     "scalemode:=fixed fixfactor:=1", "width:=180 height:=96"]:
            self.assertIn(item, source)
        self.assertEqual(source.count("LT_execute(ofc_command())"), 1)
        self.assertEqual(source.count("char(10)$"), 5)
        self.assertNotIn("LT_execute(", source.split("static bool ofc_font_prop")[0])

    def test_font_guardrails(self):
        source = compile_grid(BASE)
        self.assertIn('ofc_run(0, 0, 0);', source)
        self.assertIn('if (tickPt > 0)', source)
        self.assertIn('if (skipped)', source)
        self.assertIn('objects[i] != mask', source)
        self.assertIn('stage < 3', source)
        self.assertIn('gl.LT_get_var(prop, &value)', source)
        self.assertIn('tickPt > 100', source)
        self.assertEqual(source.count('gl.LT_execute(cmd)'), 1)

    def test_ownership_and_plot_order_checks_precede_styling(self):
        source = compile_grid(BASE)
        run = source.split('static void ofc_run(')[1].split('void ofc_merge()')[0]
        checks = ['!ofc_inputs(before)', 'LT_execute(ofc_command())',
                  'found != 1 || newCount != oldCount + 1', 'strcmp(before, after)',
                  'strcmp(created.GetName(), createdName)', '!ofc_readback(created, before)',
                  '!ofc_fonts(created,']
        positions = [run.index(check) for check in checks]
        self.assertEqual(positions, sorted(positions))
        # Short name and geometry are part of the same conditional.
        for a, b in zip(positions, positions[1:]):
            if a != positions[4]:
                self.assertIn('return;', run[a:b])
        self.assertIn('strcmp(actual, expected)', source)
        self.assertIn('!(w > 0 && h > 0)', source)
        self.assertIn('ofc_collect(gl, labelText, actual)', source)
        self.assertIn('ofc_collect(gl, name, plots)', source)

    def test_cli_no_overwrite_and_bad_config(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / 'grid.json'
            target = Path(directory) / 'new.c'
            def run():
                return subprocess.run([sys.executable, '-B', str(HERE / 'compile_grid.py'),
                                       str(config), str(target)], capture_output=True)
            for payload in [b'{"cols":2,"cols":1}', b' ' * 65537, b'\xff']:
                config.write_bytes(payload)
                self.assertNotEqual(run().returncode, 0)
                self.assertFalse(target.exists())
            config.write_text(json.dumps(BASE), encoding='utf-8-sig')
            self.assertEqual(run().returncode, 0)
            self.assertEqual(target.read_text('ascii'), compile_grid(BASE))
            target.write_text('preserve existing file', encoding='ascii')
            self.assertNotEqual(run().returncode, 0)
            self.assertEqual(target.read_text('ascii'), 'preserve existing file')

    def test_edges(self):
        for rows, cols in [(1, 2), (2, 1), (1, 24), (24, 1), (4, 6)]:
            names = [f"G{i}" for i in range(rows * cols)]
            source = compile_grid(dict(BASE, graphs=names, rows=rows, cols=cols, gapX=0,
                                       gapY=0, top=0, bottom=0, left=0, right=0, width=60))
            self.assertIn("portrait:=portrait", source)
            self.assertEqual(source.count("char(10)$"), len(names)-1)

    def test_reject(self):
        for case in [dict(rows=0), dict(cols=True), dict(width=180.0), dict(version=2),
                     dict(cols=2), dict(left=-1), dict(gapY=80), dict(height=1001),
                     dict(extra=1), dict(width=54), dict(graphs="Graph1")]:
            with self.assertRaises(ValueError):
                compile_grid(dict(BASE, **case))
        for name in ['gRaPh1', '1A', 'A"*', 'A;exit', 'A\n', 'A B', 'a'*14, 1]:
            with self.assertRaises(ValueError):
                compile_grid(dict(BASE, graphs=['Graph1', name], rows=1, cols=2))
        with self.assertRaises(ValueError):
            json.loads('{"cols":1,"cols":2}', object_pairs_hook=unique_keys)


if __name__ == "__main__":
    unittest.main()
