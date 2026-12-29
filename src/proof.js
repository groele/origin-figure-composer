// Physical print checks for the visible scene only. Use a strict allowlist:
// projects, captions, issue text and media objects can all carry private data.
const FigureProof = (() => {
  'use strict';

  function check(ok) {
    if (!ok) throw new TypeError('无法检查版面，请核对页面与面板尺寸。');
  }
  function positive(value) {
    check(Number.isFinite(value) && value > 0);
    return value;
  }
  function rect({x, y, w, h}) {
    check(Number.isFinite(x) && Number.isFinite(y));
    return {x, y, w:positive(w), h:positive(h)};
  }

  // Avoid reporting a missing pixel or a crop solely due to floating-point
  // noise. Do not round real sub-pixel shortfalls before checking quality.
  function snap(value) {
    const n = Math.round(value);
    return Math.abs(value - n) <= 32 * Number.EPSILON * Math.max(1, value) ? n : value;
  }

  function inspect(state, scene) {
    const pageMm = {w:positive(state.width), h:positive(state.height)};
    const targetDpi = positive(state.dpi);
    const pt = positive(state.pt);
    const pixels = mm => positive(mm * targetDpi / 25.4);
    // Match PNG page rounding. A panel's minimum source size instead rounds
    // up, so the requested DPI is actually attainable at its placed size.
    const targetPx = {w:Math.round(pixels(pageMm.w)), h:Math.round(pixels(pageMm.h))};
    const summary = {total:scene.frames.length, placed:0, missing:0, cropped:0,
      lowDpi:0, minDpi:null, layoutIssues:Array.isArray(scene.issues) ? scene.issues.length : 0};
    const panels = scene.frames.map(frame => {
      const {id, box, source, slot} = frame;
      check(typeof id === 'string' && /^[A-Z]$/.test(id));
      const panel = {id, frameMm:rect(frame), imageMm:null, requiredPx:null,
        dpi:null, visiblePercent:null, labelPt:frame.tag ? pt : null,
        captionPt:slot.caption ? pt : null, missing:!slot.photo, cropped:false, lowDpi:false};
      if (panel.missing) {
        summary.missing++;
        return panel;
      }

      panel.imageMm = rect(box);
      panel.requiredPx = {w:Math.ceil(snap(pixels(box.w))), h:Math.ceil(snap(pixels(box.h)))};
      // Source is the visible rectangle in original, orientation-corrected
      // pixel units. A larger PNG output cannot improve its effective DPI.
      const w = positive(source.w), h = positive(source.h);
      const widthFraction = snap(w / positive(slot.photo.w));
      const heightFraction = snap(h / positive(slot.photo.h));
      check(widthFraction <= 1 && heightFraction <= 1);
      panel.cropped = widthFraction < 1 || heightFraction < 1;
      panel.visiblePercent = snap(100 * widthFraction * heightFraction);
      panel.dpi = snap(positive(Math.min(w / box.w, h / box.h) * 25.4));
      panel.lowDpi = panel.dpi < targetDpi;
      summary.placed++;
      if (panel.cropped) summary.cropped++;
      if (panel.lowDpi) summary.lowDpi++;
      summary.minDpi = summary.minDpi === null ? panel.dpi : Math.min(summary.minDpi, panel.dpi);
      return panel;
    });
    return {format:'OFC-proof-1', pageMm, targetDpi, targetPx, summary, panels};
  }
  return Object.freeze({inspect});
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FigureProof;
