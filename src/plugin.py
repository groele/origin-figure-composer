"""Create or check the offline Origin toolbar kit without running Origin."""
import argparse
import hashlib
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from work import ROOT, build


def package():
    page = build()
    if page != (ROOT / "Workbench.html").read_bytes():
        raise ValueError("Rebuild Workbench.html with python src/work.py")
    files = {"Workbench.html": page}
    for name in ("native/INSTALL.md", "native/OFCBridge.ogs", "native/origin_bridge.py", "vendor/NOTICES.txt"):
        files[Path(name).name] = (ROOT / name).read_bytes()
    files["SHA256SUMS.txt"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in files.items()
    ).encode("ascii")
    result = BytesIO()
    with ZipFile(result, "w") as kit:
        for name, data in files.items():
            entry = ZipInfo("OriginFigureComposer/" + name, (2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            kit.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    result.seek(0)
    with ZipFile(result) as kit:
        if kit.testzip() or len(kit.namelist()) != len(files):
            raise ValueError("Invalid toolbar archive")
        for name, data in files.items():
            if kit.read("OriginFigureComposer/" + name) != data:
                raise ValueError(name)
    return result.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Create a new ZIP. Omit to validate in memory.")
    args = parser.parse_args()
    content = package()
    if args.output:
        with args.output.open("xb") as stream:
            stream.write(content)
    print("Toolbar kit verified.", hashlib.sha256(content).hexdigest())
