// Propose a calibration for one axis-aligned raster plot. The caller confirms
// the result. Positions refer to stroke centres in the sampled image.
const FigureAxisDetect = (() => {
  'use strict';

  function contrastMap(data, count) {
    const ink = new Uint8Array(count), bins = new Uint32Array(16);
    for (let i = 0, p = 0; i < count; i++, p += 4) {
      const luma = (54 * data[p] + 183 * data[p + 1] + 19 * data[p + 2] + 128) >> 8;
      // Transparent paper is treated as white.
      const alpha = data[p + 3];
      const value = alpha === 255 ? luma : 255 - Math.round((255 - luma) * alpha / 255);
      ink[i] = value;
      bins[value >> 4]++;
    }
    let mode = 0;
    for (let i = 1; i < bins.length; i++) if (bins[i] > bins[mode]) mode = i;
    if (bins[mode] < count * .32 || (mode > 5 && mode < 10)) return null;

    // Use one polarity throughout. A pale grid should not compete with axes.
    const light = mode >= 10, paper = mode * 16 + (light ? 15 : 0);
    const cutoff = Math.max(72, (light ? paper : 255 - paper) * .41);
    let marks = 0;
    for (let i = 0; i < count; i++) {
      const contrast = light ? paper - ink[i] : ink[i] - paper;
      ink[i] = contrast >= cutoff ? contrast : 0;
      if (ink[i]) marks++;
    }
    return marks && marks < count * .28 ? ink : null;
  }

  // Scan in both directions without transposing the raster. Coalesce adjacent
  // runs of comparable extent so a thick border contributes one centreline.
  function lines(ink, length, rows, stride, advance) {
    const minSpan = Math.max(14, Math.ceil(length * .26));
    const maxGap = Math.max(1, Math.floor(length / 320));
    const maxThickness = Math.max(3, Math.ceil(Math.min(length, rows) * .017));
    const groups = [];
    let previous = [];
    for (let y = 0; y < rows; y++) {
      const current = [];
      let x = 0, p = y * advance;
      while (x <= length - minSpan) {
        while (x < length && !ink[p]) { x++; p += stride; }
        if (x > length - minSpan) break;
        const start = x;
        let end = x, hits = 0, sum = 0;
        while (x < length && x - end <= maxGap + 1) {
          if (ink[p]) {
            end = x;
            hits++;
            sum += ink[p];
          }
          x++;
          p += stride;
        }
        const span = end - start + 1;
        if (span >= minSpan && hits >= span * .87) {
          let group;
          for (const g of previous) {
            if (Math.min(g.end, end) - Math.max(g.start, start) + 1 >= .7 * Math.max(g.span, span)) {
              group = g;
              break;
            }
          }
          if (!group) {
            group = {first:y, sum:0};
            groups.push(group);
          }
          if (sum > group.sum) Object.assign(group, {start, end, sum, span});
          group.last = y;
          current.push(group);
        }
      }
      previous = current;
    }
    return groups.filter(g => g.last - g.first < maxThickness).map(g => ({
      at:(g.first + g.last) / 2, a:g.start, b:g.end,
      strength:g.sum / (255 * g.span)
    }));
  }

  // Look for a closing stroke near the exposed end of an L. Both endpoints
  // must agree, otherwise a nearby tick, grid line or curve can pull the box.
  function closing(strokes, at, start, end, tolerance) {
    let best = null, distance = Infinity;
    for (const line of strokes) {
      const d = Math.abs(line.at - at);
      if (d <= tolerance && d < distance && Math.abs(line.a - start) <= tolerance &&
          Math.abs(line.b - end) <= tolerance) {
        best = line;
        distance = d;
      }
    }
    return best;
  }

  function find(image) {
    const {width, height, data} = image || {};
    if (![width, height].every(n => Number.isInteger(n) && n >= 40 && n <= 4096) ||
        width * height > 4000000 || !ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 ||
        data.length !== width * height * 4) return null;
    const ink = contrastMap(data, width * height);
    if (!ink) return null;
    const horizontal = lines(ink, width, height, 1, width);
    const vertical = lines(ink, height, width, width, 1);
    // Bound candidate matching even on busy spreadsheets and patterned images.
    if (!horizontal.length || !vertical.length || horizontal.length > 48 || vertical.length > 48)
      return null;
    const short = Math.min(width, height);
    const tolerance = Math.max(3, Math.ceil(short * .035));
    const inset = Math.max(2, Math.round(short * .009));
    const candidates = [];
    for (const bottom of horizontal) for (const left of vertical) {
      const x = left.at, base = bottom.at;
      if (Math.abs(bottom.a - x) > tolerance || Math.abs(left.b - base) > tolerance) continue;
      const right = closing(vertical, bottom.b, left.a, base, tolerance);
      const top = closing(horizontal, left.a, x, bottom.b, tolerance);
      const y = top ? top.at : left.a;
      const w = (right ? right.at : bottom.b) - x, h = base - y;
      if (x < inset || y < inset || x + w >= width - inset || base >= height - inset ||
          w < width * .25 || h < height * .25 || (w > width * .94 && h > height * .94)) continue;
      const area = w * h / (width * height);
      if (area < (top && right ? .10 : .15)) continue;
      const score = area * (bottom.strength + left.strength +
        (top ? top.strength * .35 : 0) + (right ? right.strength * .35 : 0));
      candidates.push({box:{x, y, w, h}, score});
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    // Multiple equally plausible, distinct plots need a manual measurement.
    for (const other of candidates.slice(1)) {
      if (other.score < best.score * .75) break;
      if (['x', 'y', 'w', 'h'].some(k => Math.abs(best.box[k] - other.box[k]) > tolerance))
        return null;
    }
    return best.box;
  }

  return Object.freeze({find});
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FigureAxisDetect;
