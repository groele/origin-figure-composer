"""Export named graph pages to an offline collage. Run in Origin's embedded Python.

Capture keeps the original v1 workflow. Quick and Calibrate optionally compare
native layer geometry with the actual exported pixels before proposing a frame.
"""
import base64
from io import BytesIO
import json
import math
from pathlib import Path
import re
import string
import struct
import sys
import tempfile
import zlib


MAX_LAYOUT_BYTES = 100000
MAX_BYTES = 32 * 1024 ** 2
MAX_PIXELS = 32000000
TOTAL_PIXELS = 96000000
MAX_EDGE = 16384
DPI = 300


def _unique(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("方案含重复字段。")
    return result


def _invalid_constant(value):
    raise ValueError("方案含无效数值。")


def _check_names(names):
    if not all(isinstance(s, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9]{0,12}", s) for s in names):
        raise ValueError("图窗短名应以英文字母开头，共 1 至 13 个英文字母或数字。")
    if len(set(name.lower() for name in names)) != len(names):
        raise ValueError("图窗短名重复，大小写不区分。")


def _layout(path):
    if path.suffix.lower() != ".json" or ":" in path.name or not path.is_file():
        raise ValueError("请选择工作台保存的 layout.json。")
    with path.open("rb") as stream:
        raw = stream.read(MAX_LAYOUT_BYTES + 1)
    if len(raw) > MAX_LAYOUT_BYTES:
        raise ValueError("方案超过 100000 字节。")
    doc = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique,
                     parse_constant=_invalid_constant)
    if not isinstance(doc, dict) or doc.get("format") != "OFC-plan-1" or not isinstance(doc.get("plan"), dict):
        raise ValueError("请打开 Origin 组图模式中保存的 layout.json。")
    plan = doc["plan"]
    rows, cols = plan.get("rows"), plan.get("cols")
    panels = plan.get("panels")
    if (not all(type(n) is int and 1 <= n <= 8 for n in (rows, cols))
            or not isinstance(panels, list) or len(panels) != rows * cols or len(panels) > 26):
        raise ValueError("需要 1 至 8 行、1 至 8 列的满格方案，最多 26 张图。")
    width, height = plan.get("width"), plan.get("height")
    if not all(type(n) in (int, float) and 26 <= n <= 1000 for n in (width, height)):
        raise ValueError("拼图页面宽高须在 26 至 1000 mm 之间。")
    names = [p.get("id") if isinstance(p, dict) else None for p in panels]
    _check_names(names)
    collage, requested = _grid(len(names), cols, width, height)
    return names, collage, requested


def _grid(count, cols, width, height):
    rows = math.ceil(count / cols)
    # The same spacing goes around the page and between adjacent cells.
    gap = math.floor(10 * min(4, width / (2 * (cols + 1)), height / (2 * (rows + 1)))) / 10
    cell_w = (width - gap * (cols + 1)) / cols
    cell_h = (height - gap * (rows + 1)) / rows
    labels = "lower" if cell_w >= 10 and cell_h >= 6 else "none"
    cells = string.ascii_uppercase[:count].ljust(rows * cols, ".")
    pattern = "/".join(cells[i:i + cols] for i in range(0, count, cols))
    collage = dict(width=width, height=height, gap=gap, margin=gap, pattern=pattern,
                   labels=labels, pt=9, theme="light", dpi=DPI, slots=[])
    # Actual aspect ratios are unknown before export. Cap the request for
    # very large pages and enforce hard limits again on the returned images.
    budget = math.isqrt(min(MAX_PIXELS, TOTAL_PIXELS // count))
    requested = min(budget, max(64, math.ceil(cell_w * DPI / 25.4)))
    return collage, requested


def _png_pixels(data):
    """Check framing, CRC and dimensions without allocating decoded pixels."""
    if len(data) < 33 or data[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
        raise ValueError("Origin 未生成有效 PNG。")
    w, h, bits, color, compression, filtering, interlace = struct.unpack_from(">2I5B", data, 16)
    if min(w, h) == 0 or max(w, h) > MAX_EDGE or w * h > MAX_PIXELS:
        raise ValueError("单张图尺寸无效或超过 3200 万像素、单边 16384 像素。")
    depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
    if bits not in depths.get(color, ()) or compression or filtering or interlace > 1:
        raise ValueError("PNG 格式不受支持。")
    view = memoryview(data)
    pos, has_pixels = 8, False
    while pos + 12 <= len(data):
        size, tag = struct.unpack_from(">I4s", data, pos)
        end = pos + 8 + size
        if end + 4 > len(data) or zlib.crc32(view[pos + 4:end]) != struct.unpack_from(">I", data, end)[0]:
            break
        if (pos != 8 and tag == b"IHDR") or tag in (b"acTL", b"fcTL", b"fdAT"):
            break
        if tag == b"IDAT" and size:
            has_pixels = True
        if tag == b"IEND":
            if has_pixels and not size and end + 4 == len(data):
                return w * h
            break
        pos = end + 4
    raise ValueError("PNG 不完整、校验失败或包含动画。")


def _save_new(directory, collage):
    version = "OFC-collage-2" if "axisMode" in collage else "OFC-collage-1"
    for i in range(1, 1001):
        target = directory / ("origin-collage.json" if i == 1 else f"origin-collage-{i}.json")
        try:
            stream = target.open("x", encoding="utf-8")
        except FileExistsError:
            continue
        try:
            with stream:
                json.dump({"format": version, "plan": collage}, stream, separators=(",", ":"), allow_nan=False)
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        return target
    raise FileExistsError("输出目录已有过多同名文件。")


def _check_name(page, name):
    if page is None or getattr(page, "name", None) != name:
        raise ValueError(f"未找到精确匹配的图窗 {name}，请核对工程及短名大小写。")


def _frame(page):
    """Read scoped LabTalk properties. Never activate a layer or change its unit."""
    try:
        if len(page) != 1:
            return None, "非单图层"
        layer = page[0]
        if layer.get_float("is3D") != 0 or layer.get_float("link") != 0:
            return None, "三维或关联图层"
        if layer.get_float("unit") != 1:
            return None, "图层单位不是页面百分比"
        pw, ph, rx, ry = (page.get_float(k) for k in ("width", "height", "resx", "resy"))
        if not all(math.isfinite(n) and n > 0 for n in (pw, ph, rx, ry)):
            return None, "图页尺寸或分辨率无效"
        x, y, w, h = (layer.get_float(k) for k in ("left", "top", "width", "height"))
        if not (0 < x < x + w < 100 and 0 < y < y + h < 100):
            return None, "图层边界不在页内"
        aspect = (pw / rx) / (ph / ry)
        if not math.isfinite(aspect) or aspect <= 0:
            return None, "图页比例无效"
        return (aspect, x, y, w, h), ""
    except Exception:
        return None, "无法读取图层属性"


def _edge_matches(pixels, vertical, anchor, start, length):
    """Require a thin contrasting stroke along the expected edge, on both flanks."""
    def brightness(pos, offset):
        color = pixels[offset, pos] if vertical else pixels[pos, offset]
        return (color[0] * 3 + color[1] * 6 + color[2]) / 10

    count = 48
    # Rasterization can put the line on either pixel next to the page coordinate.
    for at in (int(anchor), int(anchor) - 1, int(anchor) + 1):
        if abs(at + .5 - anchor) > 1:
            continue
        dark = light = 0
        for i in range(count):
            pos = int(start + length * (i + .5) / count)
            center = brightness(pos, at)
            a, b = brightness(pos, at - 4), brightness(pos, at + 4)
            dark += min(a, b) - center >= 48
            light += center - max(a, b) >= 48
        if max(dark, light) >= 41:
            return True
    return False


def _verify_frame(raw, requested, frame):
    """A matching aspect ratio alone cannot rule out a cropped export."""
    width, height = struct.unpack_from(">2I", raw, 16)
    aspect, left, top, wide, high = frame
    if width != requested or abs(height * aspect - width) > max(1, aspect):
        return None, "导出尺寸与整页比例不符"
    x, y = left * width / 100, top * height / 100
    w, h = wide * width / 100, high * height / 100
    if min(w, h) < 48 or min(x, y, width - x - w, height - y - h) < 6:
        return None, "轴框或边距太小"
    if width * height > 8000000:
        return None, "超出可选像素核验预算"
    try:
        from PIL import Image
        with Image.open(BytesIO(raw), formats=("PNG",)) as image:
            opaque = image.mode == "RGB" or (image.mode == "RGBA" and image.getextrema()[3] == (255, 255))
            if not opaque or "transparency" in image.info:
                return None, "仅支持不透明 RGB 像素核验"
            pixels = image.load()
            edges = [(True, x, y, h), (True, x+w, y, h), (False, y, x, w), (False, y+h, x, w)]
            if not all(_edge_matches(pixels, *edge) for edge in edges):
                return None, "未在预计位置找到连续的四边轴线"
    except ImportError:
        return None, "缺少可选组件 Pillow"
    except Exception:
        return None, "PNG 像素复核不可用"
    return dict(x=x, y=y, w=w, h=h), ""


def _export(directory, pages, collage, requested, calibrate):
    remaining, pixels = MAX_BYTES, 0
    marked = 0
    with tempfile.TemporaryDirectory(prefix="ofc_") as tmp:
        for index, (name, page) in enumerate(pages):
            _check_name(page, name)
            if calibrate:
                before, reason = _frame(page)
            # Neither the JSON nor the graph name controls a filesystem path.
            target = Path(tmp).absolute() / f"panel{index + 1}.png"
            saved = page.save_fig(str(target), type="png", replace=False, width=requested)
            _check_name(page, name)
            if not saved or Path(saved) != target or target.is_symlink() or not target.is_file():
                raise ValueError(f"图窗 {name} 导出失败或路径不符。")
            with target.open("rb") as stream:
                raw = stream.read(remaining + 1)
            remaining -= len(raw)
            if remaining < 0:
                raise ValueError("图片总大小超过 32 MiB，请拆分方案。")
            pixels += _png_pixels(raw)
            if pixels > TOTAL_PIXELS:
                raise ValueError("图片总量超过 9600 万像素，请拆分方案。")
            photo = {"name": name + ".png",
                     "src": "data:image/png;base64," + base64.b64encode(raw).decode("ascii")}
            slot = dict(photo=photo, fit="contain", x=50, y=50, caption="")
            if calibrate:
                axis = None
                if before is not None:
                    if _frame(page)[0] != before:
                        reason = "图层属性在取图期间变化"
                    else:
                        axis, reason = _verify_frame(raw, requested, before)
                if axis is not None:
                    slot["axis"] = axis
                    marked += 1
                else:
                    print(f"面板 {string.ascii_uppercase[index]} 跳过标定。{reason}。")
            collage["slots"].append(slot)
            del raw
    for name, page in pages:
        _check_name(page, name)
    if marked:
        # Only store suggestions. The user chooses a mode after inspecting them.
        collage["axisMode"] = "off"
    return _save_new(directory, collage), marked


def _planned(op, layout_path, calibrate):
    """Read an OFC-plan-1 file, export all pages and return a new collage Path."""
    path = Path(layout_path).absolute()
    names, collage, requested = _layout(path)
    pages = []
    for name in names:
        page = op.find_graph(name)
        _check_name(page, name)
        pages.append((name, page))

    return _export(path.parent, pages, collage, requested, calibrate)


def export_project(op, layout_path, *, calibrate=False):
    """Keep the v1 default and Path return value used by existing scripts."""
    return _planned(op, layout_path, calibrate)[0]


def _user_folder(op):
    folder = Path(op.path("u"))
    if not folder.is_absolute() or not folder.is_dir():
        raise FileNotFoundError("未找到 Origin 用户文件目录。")
    return folder


def _quick(op):
    """Snapshot the explicit 'open in current folder' collection once."""
    pages = [(page.name, page) for page in op.graph_list("o")]
    count = len(pages)
    if not 1 <= count <= 26:
        raise ValueError("请在当前工程文件夹打开 1 至 26 个图窗，或用方案指定需要的图窗。")
    names = [name for name, _ in pages]
    _check_names(names)
    directory = _user_folder(op) / "OriginFigureProjects"
    if directory.resolve() != directory.parent.resolve() / directory.name:
        raise ValueError("快速取图目录指向其他位置，请改用方案取图。")
    prompt = (f"将当前文件夹已打开的 {count} 张图按以下顺序导出为本地拼图。\n"
              + "、".join(names) + f"\n保存位置为 {directory}。包含完整图页与短名。")
    if not op.messagebox(prompt, True):
        return None
    directory.mkdir(exist_ok=True)
    collage, requested = _grid(count, math.ceil(math.sqrt(count)), 180, 136)
    return _export(directory, pages, collage, requested, True)


def _tick_pt(page, axis):
    # layer.axis.label.pt is documented for single-line labels in Origin 2024b+.
    try:
        if len(page) == 1:
            pt = page[0].get_float(axis + ".label.pt")
            if 0 < pt <= 1000:
                return round(pt, 3)
    except Exception:
        pass
    return None


def diagnose(op):
    """Read-only checks. No names, project paths or graph data in the report."""
    from importlib import metadata
    def version(package):
        try:
            return metadata.version(package)
        except Exception:
            return "未检测到版本"

    try:
        host = str(op.org_ver())
    except Exception:
        host = "未知"
    lines = [f"Origin {host} · Python {sys.version.split()[0]}",
             f"originpro {version('originpro')} · Pillow {version('Pillow')}（可选）"]
    try:
        folder = _user_folder(op) / "OriginFigureComposer"
        missing = [name for name in ("Workbench.html", "origin_bridge.py", "OFCBridge.ogs")
                   if not (folder / name).is_file()]
        lines.append("工具栏文件齐全。" if not missing else "工具栏缺少 " + "、".join(missing))
    except Exception:
        lines.append("用户文件目录不可用。")
    try:
        pages = op.graph_list("o")
    except Exception:
        lines.append("无法列出当前文件夹图窗，快速取图不可用。可用 Capture 按方案取图。")
        return "\n".join(lines)
    count = len(pages)
    if not 1 <= count <= 26:
        lines.append(f"当前文件夹打开 {count} 个图窗，快速取图需要 1 至 26 个。")
        return "\n".join(lines)
    sizes, available, missing = set(), 0, 0
    print("按当前文件夹已打开的图窗顺序。刻度为单行 X、Y 标签原始设置，单位 pt。")
    for index, page in enumerate(pages):
        info, reason = _frame(page)
        x, y = _tick_pt(page, "x"), _tick_pt(page, "y")
        for pt in (x, y):
            if pt is not None:
                sizes.add(pt)
            else:
                missing += 1
        if info is not None:
            available += 1
            reason = "图层占页面 %.2f%% × %.2f%%" % info[3:]
        print(f"{string.ascii_uppercase[index]}  X {x or '未知'}  Y {y or '未知'}  {reason}")
    lines.append(f"当前文件夹打开 {count} 张图，其中 {available} 张可尝试像素复核。")
    if len(sizes) > 1:
        lines.append(f"检测到不同刻度字号，已读设置在 {min(sizes):g} 到 {max(sizes):g} pt 之间。")
    elif sizes:
        lines.append(f"已读刻度字号为 {min(sizes):g} pt。")
    if missing:
        lines.append(f"有 {missing} 项字号无法读取。单行标签字号需要 Origin 2024b 或更新版本。")
    lines.append("逐图详情见 Python 控制台。")
    return "\n".join(lines)


def _open_workbench(op, collage):
    import webbrowser
    folder = _user_folder(op)
    page = folder / "OriginFigureComposer" / "Workbench.html"
    if not page.is_file():
        raise FileNotFoundError("请把完整的 OriginFigureComposer 文件夹放入 Origin 用户文件目录。")
    # Only the fixed, locally installed page can be opened. Never pass a
    # project file, graph name or data as part of the URL.
    if not webbrowser.open(page.as_uri() + ("#collage" if collage else ""), new=2):
        raise OSError("无法打开默认浏览器，请手动打开 Workbench.html。")


def main(action="capture"):
    # Importing originpro externally can start an Origin automation session.
    try:
        import PyOrigin  # noqa: F401
        import originpro as op
    except Exception as exc:
        print("请在已打开测试工程的 Origin 内嵌 Python 中运行，需安装 originpro。", exc)
        return
    try:
        if action in ("workbench", "collage"):
            _open_workbench(op, action == "collage")
            return
        if action == "diagnose":
            message = diagnose(op)
            print(message)
        elif action == "quick":
            result = _quick(op)
            if result is None:
                print("已取消取图。")
                return
            output, marked = result
            message = f"已生成 {output}。"
            try:
                _open_workbench(op, True)
            except Exception:
                message += "请手动打开 Workbench.html。"
        elif action in ("capture", "calibrate"):
            layout = op.file_dialog("*.json", "选择 Origin 组图方案 layout.json")
            if not layout:
                print("已取消取图。")
                return
            output, marked = _planned(op, layout, action == "calibrate")
            message = f"已在原方案目录生成 {output.name}。"
        else:
            raise ValueError("未知工具栏命令。")
        if action != "diagnose":
            print("已生成拼图方案。", output)
            message += "请用工作台的“打开拼图”载入。"
            if action in ("quick", "calibrate"):
                message += f"已预标定 {marked} 张。请核对轴框并补标后再对齐。"
    except Exception as exc:
        print("操作失败。", exc)
        message = "操作失败，请在 Python 控制台查看详细信息。"
    try:
        op.messagebox(message)
    except Exception:
        print(message)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "capture")
