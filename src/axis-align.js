// Axis measurements use source pixels with a top-left origin. Align the
// bottom-left axis corner within each usable area, preserving the whole photo.
const FigureAxis = (() => {
  'use strict';
  const required = ['x', 'y', 'w', 'h'];
  const allowed = new Set([...required, 'textPx']);
  function valid(axis, photo) {
    if (!axis || typeof axis !== 'object' || Array.isArray(axis) || !photo ||
        !Number.isSafeInteger(photo.w) || !Number.isSafeInteger(photo.h) ||
        !Reflect.ownKeys(axis).every(key => allowed.has(key)) ||
        !required.every(key => Object.hasOwn(axis, key) && Number.isFinite(axis[key]))) return false;
    const {x, y, w, h} = axis;
    return x >= 0 && y >= 0 && w >= 2 && h >= 2 && x + w <= photo.w && y + h <= photo.h &&
      (!('textPx' in axis) || (Object.hasOwn(axis, 'textPx') && Number.isFinite(axis.textPx) &&
        axis.textPx >= 1 && axis.textPx <= photo.h));
  }

  function usable(rect) {
    return rect && required.every(k => Number.isFinite(rect[k])) &&
      rect.w > 0 && rect.h > 0 && Number.isFinite(rect.x + rect.w) &&
      Number.isFinite(rect.y + rect.h) && rect.x + rect.w > rect.x && rect.y + rect.h > rect.y;
  }

  function spread(values) {
    const max = Math.max(...values), min = Math.min(...values);
    return max - min <= 32 * Number.EPSILON * max ? 0 : max - min;
  }

  function apply(frames, mode = 'off') {
    const issues = [];
    const result = {mode, count:0, active:false, issues,
      deltaWidthMm:0, deltaHeightMm:0, deltaTextMm:null};
    if (!['off', 'width', 'height', 'text'].includes(mode)) {
      issues.push('请选择有效的坐标轴对齐方式。');
      return result;
    }
    const group = [];
    for (const frame of frames) {
      const {axis, photo} = frame.slot;
      // A crop is a disclosure boundary. Its source and placement belong to
      // the crop editor even when the photo has a saved axis calibration.
      if (!photo || axis == null || frame.slot.fit === 'cover') continue;
      if (!valid(axis, photo)) {
        if (mode !== 'off') issues.push('面板 ' + frame.id + ' 的轴框标定无效，请重新标定。');
        continue;
      }
      result.count++;
      if (mode === 'off') continue;
      if (!usable(frame.area)) issues.push('面板 ' + frame.id + ' 的可用区域无效，请检查版式。');
      if (mode === 'text' && axis.textPx == null)
        issues.push('面板 ' + frame.id + ' 尚未标定文字高度，请测量同一字符的墨迹高度。');
      const unit = mode === 'width' ? axis.w : mode === 'height' ? axis.h : axis.textPx;
      group.push({frame, photo, axis, unit});
    }
    if (mode === 'off' || issues.length) return result;
    if (!group.length) {
      issues.push('当前版式没有可用的轴框标定，请先标定至少一张完整显示的图片。');
      return result;
    }

    // Normalize the four distances around the anchor by each photo's target
    // dimension. Maxima may come from different photos. Their joint envelope
    // must fit the smallest available width and height across the entire group.
    let left = 0, right = 0, top = 0, bottom = 0, width = Infinity, height = Infinity;
    for (const {frame, photo, axis, unit} of group) {
      left = Math.max(left, axis.x / unit);
      right = Math.max(right, (photo.w - axis.x) / unit);
      const baseline = axis.y + axis.h;
      top = Math.max(top, baseline / unit);
      bottom = Math.max(bottom, (photo.h - baseline) / unit);
      width = Math.min(width, frame.area.w);
      height = Math.min(height, frame.area.h);
    }
    const size = Math.min(width / (left + right), height / (top + bottom));
    const fromLeft = left * size + (width - (left + right) * size) / 2;
    const fromBottom = bottom * size + (height - (top + bottom) * size) / 2;

    // Stage every projection before mutating any frame. Clamp only the tiny
    // arithmetic residual at a touching edge. Never shrink or crop one photo
    // independently to compensate for a different axis aspect ratio.
    const placed = [];
    for (const {frame, photo, axis, unit} of group) {
      const {area} = frame;
      const scale = size / unit;
      const w = Math.min(area.w, photo.w * scale), h = Math.min(area.h, photo.h * scale);
      const x = area.x + Math.max(0, Math.min(area.w - w, fromLeft - axis.x * scale));
      const y = area.y + Math.max(0, Math.min(area.h - h, area.h - fromBottom - (axis.y + axis.h) * scale));
      const box = {x, y, w, h};
      const axisMm = {x:area.x + fromLeft, y:area.y + (area.h - fromBottom - axis.h * scale),
        w:axis.w * scale, h:axis.h * scale};
      const textMm = axis.textPx == null ? null : axis.textPx * scale;
      if (!usable(box) || !usable(axisMm) || (textMm !== null && !(textMm > 0 && Number.isFinite(textMm)))) {
        issues.push('面板 ' + frame.id + ' 的标定尺寸超出可用精度，请检查版面与标定值。');
        return result;
      }
      placed.push({box, source:{x:0, y:0, w:photo.w, h:photo.h}, axisMm, textMm});
    }
    group.forEach(({frame}, i) => Object.assign(frame, placed[i]));
    result.active = true;
    result.deltaWidthMm = spread(placed.map(p => p.axisMm.w));
    result.deltaHeightMm = spread(placed.map(p => p.axisMm.h));
    if (placed.every(p => p.textMm !== null)) result.deltaTextMm = spread(placed.map(p => p.textMm));
    return result;
  }

  return Object.freeze({valid, apply});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FigureAxis;
