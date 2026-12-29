"""Build or check the standalone offline page. No browser or network required."""
import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def build():
    body = read("native/FigureGrid.c")
    pattern = r"// BEGIN GRID\n.*?// END GRID"
    template, count = re.subn(pattern, "// BEGIN GRID\n/*GRID_VALUES*/\n// END GRID",
                              body, flags=re.S)
    if count != 1 or template.count("/*GRID_VALUES*/") != 1:
        raise ValueError("Expected one marked grid template in FigureGrid.c")
    code = json.dumps(template).replace("<", r"\u003c")
    parts = {"ENGINE": read("src/engine.js"),
             "APP": "const C_TEMPLATE=" + code + ";\n" + read("src/app.js")}
    page = read("src/workbench.html")
    for name, content in parts.items():
        marker = f"/*{name}*/"
        if page.count(marker) != 1 or "</script" in content.lower():
            raise ValueError(f"Invalid injection point or script body for {name}")
        page = page.replace(marker, content)
    return page.encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail if a rebuild would change Workbench.html")
    args = parser.parse_args()
    dest = ROOT / "Workbench.html"
    expected = build()
    if args.check:
        if not dest.is_file() or dest.read_bytes() != expected:
            parser.error("Stale Workbench.html. Rebuild with python src/work.py")
        print("Workbench matches its sources.")
    else:
        dest.write_bytes(expected)
