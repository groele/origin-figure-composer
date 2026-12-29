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
    args = parser.parse_args()
    run(sys.executable, "-B", "src/work.py", "--check")
    run("node", "--check", "src/app.js")
    run("node", "--check", "src/collage.js")
    for module in ["mosaic", "mosaic-export", "image-header", "office-media"]:
        run("node", "src/" + module + "-test.js")
    run("node", "src/engine-test.js")
    run("node", "src/property-test.js")
    run(sys.executable, "-B", "native/test_grid.py", "-v")
    if args.browser:
        run(sys.executable, "-B", "src/browser.py")
        run(sys.executable, "-B", "src/collage-browser.py")
