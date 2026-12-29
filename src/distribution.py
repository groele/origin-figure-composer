"""Build and verify the offline toolkit using only explicitly listed files."""
import argparse
import hashlib
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

import plugin
import sdk
from work import ROOT


MANIFEST = "SHA256SUMS.txt"
TOOLBAR = ("Workbench.html", "OFCBridge.ogs", "origin_bridge.py", "INSTALL.md", "NOTICES.txt", MANIFEST)
ASSETS = (
    "ai/README.md", "ai/ofc_review.py", "ai/TICKS.md", "ai/measure_ticks.py",
    "LINK.md", "powerpoint/FigureLink.bas", "powerpoint/Build-FigureLink.ps1", "powerpoint/customUI.xml",
    "integrations/refresh_collage.py", "integrations/REFRESH.md",
    "START-HERE.txt", "FEATURES.md", "SLIDES.md",
    "batch/ofc_batch.py", "batch/README.md",
    "integrations/README.md", "integrations/matplotlib_ofc.py", "integrations/example_matplotlib.py",
    "sdk/README.md", "sdk/example.js",
)
EXAMPLES = ("example.json", "example.png", "example.pdf", "example.pptx", "book.json", "slides.pptx")


def _read(root, name):
    path = root / name
    if path.is_symlink() or path.resolve(strict=True) != path or not path.is_file():
        raise ValueError(f"Expected a regular file within the source directory: {name}")
    return path.read_bytes()


def _manifest(files):
    return "".join(
        f"{hashlib.sha256(files[name]).hexdigest()}  {name}\n" for name in sorted(files)
    ).encode("ascii")


def build(examples=None) -> bytes:
    """Return a verified ZIP. An explicit example directory must contain the full sample set."""
    names = ["OriginFigureComposer/" + name for name in TOOLBAR]
    with ZipFile(BytesIO(plugin.package())) as toolbar:
        if sorted(toolbar.namelist()) != sorted(names):
            raise ValueError("Unexpected toolbar contents")
        files = {name: toolbar.read(name) for name in names}
    files.update((name, _read(ROOT, name)) for name in ASSETS)
    files["START-HERE.txt"] = files["START-HERE.txt"].decode("utf-8-sig").encode("utf-8-sig")
    module = "powerpoint/FigureLink.bas"
    files[module] = files[module].decode("ascii").replace("\r\n","\n").replace("\n","\r\n").encode("ascii")
    files["sdk/figure-kit.js"] = sdk.build()
    if examples is not None:
        folder = Path(examples)
        if folder.is_symlink() or not folder.is_dir():
            raise ValueError("Choose a local examples directory")
        folder = folder.resolve(strict=True)
        files.update(("Examples/" + name, _read(folder, name)) for name in EXAMPLES)
    files[MANIFEST] = _manifest(files)

    result = BytesIO()
    with ZipFile(result, "w") as archive:
        for name in sorted(files):
            entry = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, files[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(result) as archive:
        if archive.namelist() != sorted(files):
            raise ValueError("Unexpected toolkit contents")
        for name, expected in files.items():
            # Reading the complete entry checks its CRC as well.
            if archive.read(name) != expected:
                raise ValueError(f"Toolkit verification failed for {name}")
    return result.getvalue()


def _save_new(path, content):
    # Open exclusively before entering the cleanup block. An existing file
    # must survive even when the caller chooses the same name twice.
    stream = path.open("xb")
    try:
        with stream:
            if stream.write(content) != len(content):
                raise OSError("Incomplete ZIP write")
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--examples", type=Path, help="Include the six fixed samples from this directory")
    parser.add_argument("--output", type=Path, help="Create a new ZIP. Omit to verify in memory.")
    args = parser.parse_args()
    try:
        content = build(args.examples)
        if args.output is not None:
            _save_new(args.output, content)
    except (OSError, ValueError, BadZipFile) as exc:
        parser.error(str(exc))
    print("Toolkit verified.", hashlib.sha256(content).hexdigest())


if __name__ == "__main__":
    main()
