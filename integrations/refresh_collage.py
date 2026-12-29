"""按 Origin 图窗短名更新图联拼图，保留旧排版，始终另存。"""
import argparse
import base64
import json
from pathlib import Path
import re
import struct
import zlib


MAX_PROJECT = 48 * 1024**2
MAX_IMAGES = 32 * 1024**2
MAX_PIXELS = 96_000_000
PLAN = {"width", "height", "margin", "gap", "pt", "theme", "labels", "dpi", "pattern", "slots"}
SLOT = {"photo", "fit", "x", "y", "caption"}


def require(ok, message="工程格式无效。请在工作台重新保存拼图。"):
    if not ok:
        raise ValueError(message)


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "工程含重复字段。")
    return obj


def number(n, lo, hi):
    return type(n) in (int, float) and lo <= n <= hi


def text(s, maximum):
    return (isinstance(s, str) and not re.search(r"[\x00-\x1f\ud800-\udfff\ufffe\uffff]", s)
            and len(s.encode("utf-16-le")) <= 2 * maximum)


def layout(plan):
    """Visible slots follow the first appearance of each letter, even for spans."""
    require(number(plan["width"], 26, 1000) and number(plan["height"], 26, 1000))
    require(number(plan["margin"], 0, 200) and number(plan["gap"], 0, 200))
    require(type(plan["pt"]) is int and 5 <= plan["pt"] <= 60)
    require(plan["dpi"] in (96, 150, 300, 600, 1200) and plan["theme"] in ("light", "dark", "clear"))
    require(plan["labels"] in ("lower", "upper", "number", "none"))
    pattern = plan["pattern"]
    require(isinstance(pattern, str) and len(pattern) <= 100)
    rows = re.split(r"/|\r\n?|\n", pattern.strip())
    cols = len(rows[0])
    require(1 <= len(rows) <= 8 and 1 <= cols <= 8 and
            all(len(row) == cols and re.fullmatch("[A-Z.]+", row) for row in rows))
    groups = {}
    for y, row in enumerate(rows):
        for x, letter in enumerate(row):
            if letter != ".":
                groups.setdefault(letter, []).append((x, y))
    require(isinstance(plan["slots"], list) and 1 <= len(groups) <= len(plan["slots"]) <= 26)
    # Match the workbench's Mosaic.plan precision bounds as well as its units.
    gap, margin = plan["gap"], plan["margin"]
    for dim, count, index in (("width", cols, 0), ("height", len(rows), 1)):
        total = plan[dim]
        eps = 32 * 2**-52 * total
        space = total - (2 * margin + gap * (count - 1))
        require(space > eps)
        cell, end = space / count, 0
        for i in range(count):
            start = margin + i * cell + i * gap
            require(not (i and gap) or start > end)
            end = start + cell
            require(end > start)
        require(not margin or end < total)
        for cells in groups.values():
            span = len({p[index] for p in cells})
            require(.1 - (cell * span + gap * (span - 1)) <= eps)
    for cells in groups.values():
        x, y = zip(*cells)
        require((max(x)-min(x)+1) * (max(y)-min(y)+1) == len(cells), "跨格面板须为连续矩形。")
    return list(groups)


def png_size(raw):
    """Check chunk boundaries, CRCs and the bounded decompressed scanline size."""
    bad = "PNG 图像损坏、尺寸无效或含动画。"
    require(len(raw) >= 33 and raw[:16] == b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR", bad)
    w, h, bits, color, coding, filtering, interlace = struct.unpack_from(">II5B", raw, 16)
    limits(w, h)
    depths = {0:(1,2,4,8,16), 2:(8,16), 3:(1,2,4,8), 4:(8,16), 6:(8,16)}
    require(bits in depths.get(color, ()) and not coding and not filtering and interlace <= 1, bad)
    bpp = bits * {0:1, 2:3, 3:1, 4:2, 6:4}[color]
    passes = ((0,0,8,8), (4,0,8,8), (0,4,4,8), (2,0,4,4), (0,2,2,4),
              (1,0,2,2), (0,1,1,2)) if interlace else ((0,0,1,1),)
    # One filter byte per scanline. Store lengths only, never decoded pixels.
    lines = []
    for x, y, dx, dy in passes:
        if x < w and y < h:
            stride = 1 + (len(range(x, w, dx)) * bpp + 7) // 8
            lines.extend([stride] * len(range(y, h, dy)))
    decoder = zlib.decompressobj()
    view = memoryview(raw)
    pos, row, skip = 8, 0, 0
    palette = False
    while pos + 12 <= len(raw):
        size, tag = struct.unpack_from(">I4s", raw, pos)
        end = pos + 8 + size
        require(end+4 <= len(raw) and zlib.crc32(view[pos+4:end]) == struct.unpack_from(">I", raw, end)[0], bad)
        require(tag not in (b"acTL", b"fcTL", b"fdAT") and (tag != b"IHDR" or pos == 8), bad)
        if tag == b"PLTE":
            require(0 < size <= 768 and size % 3 == 0, bad)
            palette = True
        elif tag == b"IDAT":
            require(color != 3 or palette, bad)
            for start in range(pos + 8, end, 65536):
                block = view[start:min(end, start + 65536)]
                while block:
                    try:
                        chunk = decoder.decompress(block, 65536)
                    except zlib.error as exc:
                        raise ValueError(bad) from exc
                    require(not decoder.unused_data, bad)
                    while skip < len(chunk):
                        require(row < len(lines) and chunk[skip] <= 4, bad)
                        skip += lines[row]
                        row += 1
                    skip -= len(chunk)
                    block = decoder.unconsumed_tail
        elif tag == b"IEND":
            require(end+4 == len(raw) and not size and decoder.eof and row == len(lines) and not skip, bad)
            return w, h
        else:
            require(tag == b"IHDR" or tag[0] & 32, bad)
        pos = end + 4
    raise ValueError(bad)


def spare_size(raw, kind):
    """For unchanged JPEG/WebP spares inspect encoded frame headers only."""
    bad = "候选区图片格式无效。"
    if kind == "jpeg":
        require(raw.startswith(b"\xff\xd8") and raw.endswith(b"\xff\xd9"), bad)
        p, frame = 2, None
        while p+3 < len(raw):
            require(raw[p] == 255, bad)
            while p < len(raw) and raw[p] == 255:
                p += 1
            require(p+3 <= len(raw), bad)
            tag = raw[p]
            size = int.from_bytes(raw[p+1:p+3], "big")
            require(2 <= size <= len(raw)-p-1, bad)
            if tag in (0xc0, 0xc1, 0xc2):
                require(not frame and size >= 11 and size == 8+3*raw[p+8], bad)
                h, w = struct.unpack_from(">HH", raw, p+4)
                frame = w, h
            if tag == 0xda:
                require(frame and size >= 8 and size == 6+2*raw[p+3] and p+size+3 < len(raw), bad)
                return frame
            p += 1+size
    elif kind == "webp":
        require(raw[:4] == b"RIFF" and raw[8:12] == b"WEBP", bad)
        end = 8 + int.from_bytes(raw[4:8], "little")
        require(end <= len(raw), bad)
        p, frame, canvas = 12, None, None
        while p < end:
            require(p+8 <= end, bad)
            tag, size = struct.unpack_from("<4sI", raw, p)
            offset = p+8
            p = offset+size+(size & 1)
            require(p <= end and tag not in (b"ANIM", b"ANMF"), bad)
            data = raw[offset:offset+min(10, size)]
            if tag == b"VP8X":
                require(offset == 20 and size == 10 and not data[0] & 2, bad)
                canvas = 1+int.from_bytes(data[4:7], "little"), 1+int.from_bytes(data[7:10], "little")
            elif tag == b"VP8 ":
                require(not frame and size >= 10 and not data[0] & 1 and data[3:6] == b"\x9d\x01\x2a", bad)
                frame = tuple(v & 16383 for v in struct.unpack_from("<HH", data, 6))
            elif tag == b"VP8L":
                require(not frame and size >= 5 and data[0] == 47, bad)
                bits = int.from_bytes(data[1:5], "little")
                require(not bits >> 29, bad)
                frame = (bits & 16383)+1, ((bits >> 14) & 16383)+1
        require(frame and (not canvas or frame == canvas), bad)
        return frame
    raise ValueError(bad)


def limits(w, h):
    require(1 <= min(w, h) and max(w, h) <= 16384 and w*h <= 32_000_000, "单图尺寸超限。")


def check_axis(axis, w, h):
    return (isinstance(axis, dict) and set(axis) in (set("xywh"), set("xywh") | {"textPx"})
            and all(number(axis[k], 0 if k in "xy" else 2, w if k in "xw" else h) for k in "xywh")
            and axis["x"] + axis["w"] <= w and axis["y"] + axis["h"] <= h
            and number(axis.get("textPx", 1), 1, h))


def check_slot(slot, active, calibrated):
    require(isinstance(slot, dict) and set(slot) in (SLOT, SLOT | {"axis"}))
    require(slot["fit"] in ("contain", "cover") and text(slot["caption"], 60))
    require(all(type(slot[k]) is int and 0 <= slot[k] <= 100 for k in ("x","y")))
    photo = slot["photo"]
    if photo is None:
        require("axis" not in slot)
        return 0, 0
    require(isinstance(photo, dict) and set(photo) == {"name", "src"} and text(photo["name"], 160))
    require(isinstance(photo["src"], str))
    prefix, sep, data = photo["src"].partition(",")
    require(sep and prefix in ("data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64"))
    kind = prefix[11:-7]
    if active:
        require(slot["fit"] == "contain", "待更新面板有铺满裁剪图，请在工作台核对后改为完整显示。")
        require(kind == "png" and re.fullmatch("[A-Za-z][A-Za-z0-9]{0,12}\\.png", photo["name"]),
                "可见图片须使用图窗短名加 .png 的原始文件名。")
    require(len(data) % 4 == 0 and len(data) - len(data.rstrip("=")) <= 2, "图片编码无效。")
    raw = base64.b64decode(data, validate=True)
    require(0 < len(raw) <= MAX_IMAGES, "图片为空或超过 32 MiB。")
    w, h = png_size(raw) if kind == "png" else spare_size(raw, kind)
    limits(w, h)
    if "axis" in slot:
        axis = slot["axis"]
        require(calibrated and (check_axis(axis, w, h) or (kind != "png" and check_axis(axis, h, w))),
                "标定无效或超过图像边界。")
    return len(raw), w*h


def budget(sizes):
    require(sum(b for b, _ in sizes) <= MAX_IMAGES, "图片合计超过 32 MiB。")
    require(sum(n for _, n in sizes) <= MAX_PIXELS, "图片合计超过 9600 万像素。")


def read(path, incoming):
    path = Path(path)
    require(path.suffix.lower() == ".json" and path.is_file() and not path.is_symlink(), "请指定本地拼图 JSON 文件。")
    with path.open("rb") as stream:
        raw = stream.read(MAX_PROJECT+1)
    require(len(raw) <= MAX_PROJECT, "工程超过 48 MiB。")
    doc = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique)
    require(isinstance(doc, dict) and set(doc) == {"format", "plan"} and
            doc["format"] in ("OFC-collage-1", "OFC-collage-2"))
    v2 = doc["format"] == "OFC-collage-2"
    plan = doc["plan"]
    require(isinstance(plan, dict) and set(plan) == (PLAN | {"axisMode"} if v2 else PLAN))
    require(not v2 or plan["axisMode"] in ("width", "height", "text", "off"))
    ids = layout(plan)
    slots = plan["slots"]
    require(not incoming or len(slots) == len(ids), "新取图工程含候选区，请使用直接取图的工程。")
    names, sizes = set(), []
    for i, slot in enumerate(slots):
        sizes.append(check_slot(slot, i < len(ids), v2))
        if i < len(ids) and slot["photo"]:
            name = slot["photo"]["name"]
            require(name.lower() not in names, "可见图窗短名重复。")
            names.add(name.lower())
    budget(sizes)
    require(not v2 or any("axis" in slot for slot in slots), "标定版工程缺少标定。")
    require(names and (not incoming or len(names) == len(ids)), "请确认新工程没有空位，旧工程至少有一张可见图片。")
    return plan, ids, sizes


def refresh(project, incoming, output=None):
    """Check both projects, replace only matching visible photos, optionally save a new JSON."""
    old, ids, sizes = read(project, False)
    new, _, fresh = read(incoming, True)
    replacements = {slot["photo"]["name"]: slot for slot in new["slots"]}
    mapping = {}
    marked = 0
    for key, slot in zip(ids, old["slots"]):
        if slot["photo"] is None:
            continue
        name = slot["photo"]["name"]
        replacement = replacements.pop(name, None)
        require(replacement, f"面板 {key} 缺少完全同名的新图，请核对图窗短名和大小写。")
        mapping[key] = name
        slot["photo"] = replacement["photo"]
        slot.pop("axis", None)
        if "axis" in replacement:
            slot["axis"] = replacement["axis"]
            marked += 1
    require(not replacements, "新取图工程有多余图窗。请按旧工程可见图片清单重新取图。")
    budget(fresh + sizes[len(ids):])
    version = "OFC-collage-1"
    old.pop("axisMode", None)
    if any("axis" in s for s in old["slots"]):
        old["axisMode"] = "off"
        version = "OFC-collage-2"
    payload = json.dumps({"format":version, "plan":old}, ensure_ascii=False,
                         allow_nan=False, separators=(",", ":")).encode("utf-8")
    require(len(payload) <= MAX_PROJECT, "新工程超过 48 MiB。")
    if output is not None:
        target = Path(output)
        require(target.suffix.lower() == ".json" and ":" not in target.name, "请使用新的 .json 文件。")
        stream = target.open("xb")
        try:
            with stream:
                if stream.write(payload) != len(payload):
                    raise OSError("工程未完整写入。")
        except BaseException:
            target.unlink(missing_ok=True)
            raise
    return mapping, marked


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", help="保留排版的原拼图工程")
    parser.add_argument("incoming", help="本轮导出的 origin-collage.json")
    destination = parser.add_mutually_exclusive_group(required=True)
    destination.add_argument("-o", "--output", help="新工程 .json 路径")
    destination.add_argument("--check", action="store_true", help="仅预检并列出本机面板对应关系")
    args = parser.parse_args()
    try:
        mapping, marked = refresh(args.project, args.incoming, args.output)
    except FileExistsError:
        parser.error("文件已存在，请指定新的输出文件。")
    except (ValueError, OSError, RecursionError) as exc:
        parser.error(f"无法更新拼图。{exc}")
    if args.check:
        for panel, name in mapping.items():
            print(f"{panel} ← {name}")
    print(f"已核对 {len(mapping)} 张图片，含 {marked} 个新标定。")
    if args.output:
        print("已另存。请在工作台打开新拼图，逐张复核后再启用对齐。")


if __name__ == "__main__":
    main()
