"""Build or check the standalone offline page. No browser or network required."""
import argparse
import hashlib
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
    bridge = json.dumps(read("native/origin_bridge.py")).replace("<", r"\u003c")
    parts = {"ENGINE": read("src/engine.js"),
             "APP": f"const C_TEMPLATE={code};\nconst ORIGIN_BRIDGE={bridge};\n" + read("src/app.js")}
    notices = read("vendor/NOTICES.txt")
    if "*/" in notices:
        raise ValueError("Invalid vendor notice")
    bundle = read("vendor/pptxgen.bundle.js")
    expected = re.search(r"^Distributed SHA-256\n([a-f0-9]{64})$", notices, re.M)
    if not expected or hashlib.sha256(bundle.encode("utf-8")).hexdigest() != expected[1]:
        raise ValueError("PowerPoint bundle differs from vendor/NOTICES.txt")
    parts["OFFICE_VENDOR"] = "/*\n" + notices + "\n*/\n" + bundle
    parts["WORKBENCH_STYLE"] = read("src/base.css") + "\n" + read("src/origin.css")
    parts["AXIS_DETECT"] = read("src/axis-detect.js")
    modules = (
        "mosaic", "pdf-export", "image-header", "office-media", "mosaic-export",
        "axis-align", "axis-worker", "axis-demo", "axis-editor", "figure-scene",
        "figure-preview", "recipe", "proof", "raster-cache", "figure-kit",
        "slide-book", "kit-ui", "review", "review-ui", "workspace-ui", "collage",
    )
    styles = ("collage", "axis-editor", "slide-book", "kit", "workspace")
    parts["COLLAGE_TOOLS"] = "\n".join(read(f"src/{name}.js") for name in modules)
    parts["COLLAGE_STYLE"] = "\n".join(read(f"src/{name}.css") for name in styles)
    page, collage = read("src/workbench.html"), read("src/collage.html")
    if page.count("<!--COLLAGE_BODY-->") != 1 or collage.count("<!--BOOK-->") != 1:
        raise ValueError("Missing workbench markup slot")
    if collage.count("<!--REVIEW-->") != 1:
        raise ValueError("Missing review markup slot")
    collage = collage.replace("<!--REVIEW-->", read("src/review.html"))
    markup = (collage.replace("<!--BOOK-->", read("src/slide-book.html")),
              read("src/axis-editor.html"), read("src/tool-map.html"))
    page = page.replace("<!--COLLAGE_BODY-->", "\n".join(markup))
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
