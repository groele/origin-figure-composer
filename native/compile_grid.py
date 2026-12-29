"""Generate a fixed Origin C grid from a version 1 JSON file, without running Origin."""
import argparse
import json
from pathlib import Path
import re

LIMITS = {"version": (1, 1), "width": (1, 1000), "height": (1, 1000),
          "rows": (1, 24), "cols": (1, 24)}
LIMITS.update(dict.fromkeys(("left", "right", "top", "bottom", "gapX", "gapY"), (0, 999)))


def unique_keys(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError("duplicate JSON key")
    return obj


def compile_grid(config):
    if type(config) is not dict or set(config) != set(LIMITS) | {"graphs"}:
        raise ValueError("expected exactly the keys shown in grid.json")
    for key, (low, high) in LIMITS.items():
        n = config[key]
        if type(n) is not int or not low <= n <= high:
            raise ValueError(f"{key} must be an integer in [{low}, {high}]")
    names = config["graphs"]
    r, c = config["rows"], config["cols"]
    if type(names) is not list or len(names) != r * c or not 2 <= r * c <= 24:
        raise ValueError("require 2-24 graphs filling every cell")
    if any(type(s) is not str or not re.fullmatch(r"[A-Za-z][A-Za-z0-9]{0,12}", s) for s in names):
        raise ValueError("use short names with 1-13 ASCII alphanumerics starting with a letter")
    if len({s.lower() for s in names}) != len(names):
        raise ValueError("duplicate graph")
    w, h = config["width"], config["height"]
    left, right = config["left"], config["right"]
    top, bottom = config["top"], config["bottom"]
    gx, gy = config["gapX"], config["gapY"]
    fw, fh = (w-left-right-(c-1)*gx)/c, (h-top-bottom-(r-1)*gy)/r
    if min(fw, fh) <= 0:
        raise ValueError("no space for frames")
    orientation = "landscape" if w >= h else "portrait"
    definitions = {"COUNT": r*c, "COLS": c, "LEFT": left, "TOP": top,
                   "GX": gx, "GY": gy, "W": fw, "H": fh}
    lines = [f"#define OFC_{k} {v}" for k, v in definitions.items()]
    lines += ["static string ofc_input_name(int index)", "{"]
    lines += [f'    if (index == {i}) return "{name}";' for i, name in enumerate(names)]
    lines += ['    return "";', "}", "static string ofc_command()", "{",
              '    string cmd = "merge_graph option:=specified graphs:=";']
    for i, name in enumerate(names):
        prefix = "+char(10)$+" if i else ""
        lines.append(f'    cmd += "{prefix}\\"{name}\\"";')
    options = [f"keep:=1 row:={r} col:={c} dir:=horz arrange:=1",
               "aspectratio:=0 groupgraph:=0 linkarrange:=0",
               f"portrait:={orientation} unit:=mm width:={w} height:={h}",
               f"spaceunit:=mm xgap:={gx} ygap:={gy}",
               f"leftmg:={left} rightmg:={right} topmg:={top} bottommg:={bottom}",
               "scalemode:=fixed fixfactor:=1 ogp:=[<new>];"]
    lines += [f'    cmd += " {opt}";' for opt in options]
    lines += ["    return cmd;", "}"]
    template = Path(__file__).with_name("FigureGrid.c").read_text(encoding="ascii")
    a, b = template.split("// BEGIN GRID\n")
    _, z = b.split("// END GRID\n")
    return a + "// BEGIN GRID\n" + "\n".join(lines) + "\n// END GRID\n" + z


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("grid", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        if args.output.suffix.lower() != ".c" or ":" in args.output.name:
            raise ValueError("use a new .c output file")
        with args.grid.open("rb") as stream:
            data = stream.read(65537)
        if len(data) > 65536:
            raise ValueError("config larger than 64 KiB")
        source = compile_grid(json.loads(data.decode("utf-8-sig"), object_pairs_hook=unique_keys))
        with args.output.open("x", encoding="ascii") as stream:
            stream.write(source)
    except (ValueError, OSError, RecursionError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
