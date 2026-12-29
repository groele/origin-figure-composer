// The preview, proof and exporters share this geometry. Frames, areas, placed
// boxes and measured text use millimetres. Source rectangles use original pixels.
const FigureScene = (() => {
  'use strict';
  const planner = typeof module !== 'undefined' && module.exports ? require('./mosaic.js') : Mosaic;
  const mmPerPoint = 25.4 / 72;

  function place(slot, area) {
    const {photo, fit} = slot;
    if (!photo) return {box:null, source:null};
    const contain = fit === 'contain';
    const scale = (contain ? Math.min : Math.max)(area.w / photo.w, area.h / photo.h);
    const w = Math.min(photo.w * scale, area.w);
    const h = Math.min(photo.h * scale, area.h);
    const box = {x:area.x + (area.w - w) / 2, y:area.y + (area.h - h) / 2, w, h};
    // The entire source is visible in contain mode. Do not divide rounded
    // display dimensions back into subtly different cache keys.
    if (contain) return {box, source:{x:0, y:0, w:photo.w, h:photo.h}};
    const sw = Math.min(photo.w, w / scale);
    const sh = Math.min(photo.h, h / scale);
    const source = {x:(photo.w - sw) * slot.x / 100, y:(photo.h - sh) * slot.y / 100, w:sw, h:sh};
    return {box, source};
  }

  // Accept the same validated state used by the editor. Slot references are
  // read-only here, so callers need not clone large photos to measure a scene.
  function compose(state, textWidth) {
    const plan = planner.plan(state);
    const issues = [...plan.errors], labels = state.labels;
    const size = state.pt * mmPerPoint;
    const line = size * 1.55;
    const showLine = labels !== 'none' || state.slots.slice(0, plan.frames.length).some(s => s.caption);
    const inset = showLine ? line : 0;
    let missing = 0;
    const frames = plan.frames.map((f, i) => {
      const slot = state.slots[i];
      const letter = String.fromCharCode(65 + i);
      const tag = ({lower:'(' + letter.toLowerCase() + ')', upper:letter, number:String(i + 1), none:''})[labels];
      const offset = tag ? textWidth(tag, true) + size * .8 : 0;
      const h = f.h - inset;
      if (h < .5 || offset + (slot.caption ? textWidth(slot.caption, false) * 1.05 : 0) > f.w)
        issues.push('面板 ' + f.id + ' 空间不足，请缩短标题、减小字号或放大版面。');
      const area = {x:f.x, y:f.y + inset, w:f.w, h:Math.max(.1, h)};
      const {box, source} = place(slot, area);
      if (!box) missing++;
      return {...f, tag, offset, slot, area, box, source};
    });
    const fg = state.theme === 'dark' ? '#ffffff' : '#192d39';
    const bg = state.theme === 'dark' ? '#162e3a' : state.theme === 'light' ? '#ffffff' : 'transparent';
    return {frames, missing, issues, line, fg, bg};
  }

  return Object.freeze({compose});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FigureScene;
