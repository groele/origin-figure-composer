"""Run offline checks against the checkout without rewriting any output."""
import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent


def run(*argv):
    print(">", *argv, flush=True)
    subprocess.run(argv, cwd=ROOT, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", action="store_true", help="Also run Playwright and Chromium")
    parser.add_argument("--all", action="store_true", help="Include Chromium, Matplotlib, LibreOffice and Inkscape")
    args = parser.parse_args()
    run(sys.executable, "-B", "src/work.py", "--check")
    run(sys.executable, "-B", "src/plugin.py")
    run(sys.executable, "-B", "src/distribution.py")
    run(sys.executable, "-B", "src/sdk.py", *(["--browser"] if args.browser or args.all else []))
    run(sys.executable, "-B", "ai/test_review.py", "-v")
    run(sys.executable, "-B", "integrations/test_refresh_collage.py")
    run(sys.executable, "-B", "powerpoint/test_ribbon.py")
    for module in ("review-ui", "axis-worker", "kit-ui", "workspace-ui", "axis-editor"):
        run("node", "--check", f"src/{module}.js")
    run("node", "--check", "src/figure-preview.js")
    run("node", "--check", "src/app.js")
    run("node", "--check", "src/collage.js")
    for module in ["review", "slide-book", "figure-kit", "pdf-export", "mosaic", "mosaic-export", "image-header", "office-media",
                   "axis-align", "axis-detect", "axis-demo", "figure-scene", "recipe", "proof", "raster-cache"]:
        run("node", "src/" + module + "-test.js")
    run("node", "src/engine-test.js")
    run("node", "src/property-test.js")
    run(sys.executable, "-B", "native/test_grid.py", "-v")
    run(sys.executable, "-B", "native/test_origin_bridge.py", "-v")
    if args.browser or args.all:
        run(sys.executable, "-B", "src/browser.py")
        run(sys.executable, "-B", "src/collage-browser.py")
        run(sys.executable, "-B", "src/core-browser.py")
        run(sys.executable, "-B", "src/axis-export-test.py")
        run(sys.executable, "-B", "src/axis-state-test.py")
        run(sys.executable, "-B", "src/axis-ui-test.py")
        run(sys.executable, "-B", "ai/test_workbench.py")
        run(sys.executable, "-B", "src/kit-browser.py", *(["--pdf"] if args.all else []))
        run(sys.executable, "-B", "src/slide-book-browser.py", *(["--interop"] if args.all else []))
    if args.all:
        run(sys.executable, "-B", "integrations/test_matplotlib_ofc.py")
        run(sys.executable, "-B", "integrations/verify_workbench.py")
        run(sys.executable, "-B", "src/axis-plot-test.py")
        run(sys.executable, "-B", "src/interop.py")
        run(sys.executable, "-B", "ai/test_ticks.py")
        run(sys.executable, "-B", "batch/test_batch.py")
