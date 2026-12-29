/**
 * Plan equal-size axis frames in row-major order. All lengths are millimetres.
 * 'auto' expands deficient gutters and outer margins only. Safety applies
 * between neighbours, never at page edges. Zero locks mean 'fill available'.
 * For manual spacing conflicts frames are preview-only. Always check ok.
 */
function planGrid(o) {
  'use strict';
  const errors = [];
  const result = {ok: false, errors, frames: [], w: 0, h: 0, gapsX: [], gapsY: [],
                  needWidth: 0, needHeight: 0};
  const reject = message => { errors.push(message); return result; };
  const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const valid = x => Number.isFinite(x) && x >= 0;
  const sideNames = ['left', 'right', 'top', 'bottom'];
  if (!record(o)) return reject('请输入布局参数。');
  const {width, height, rows, cols, panels, auto, safety} = o;
  if (![rows, cols].every(n => Number.isInteger(n) && n >= 1 && n <= 8))
    return reject('行数和列数必须是 1 到 8 的整数。');
  if (![width, height].every(n => Number.isFinite(n) && n > 0))
    return reject('页面宽度和高度必须是正的有限数。');
  if (typeof auto !== 'boolean') return reject('自动留白开关必须是布尔值。');
  for (const key of [...sideNames, 'gapX', 'gapY', 'safety', 'lockW', 'lockH']) {
    if (!valid(o[key])) return reject(key + ' 必须是非负有限数。');
  }
  if (!Array.isArray(panels) || !panels.length || panels.length > rows * cols)
    return reject('子图数量应在 1 到 ' + (rows * cols) + ' 之间。');

  const ids = new Set();
  const left = Array(cols).fill(0), right = Array(cols).fill(0);
  const top = Array(rows).fill(0), bottom = Array(rows).fill(0);
  for (let i = 0; i < panels.length; ++i) {
    const p = panels[i], label = '第 ' + (i + 1) + ' 张子图';
    if (!record(p) || !sideNames.every(key => valid(p[key])))
      return reject(label + '的四个外伸量必须是非负有限数。');
    const id = p.id;
    if (!(typeof id === 'string' && id.trim()) && !(Number.isSafeInteger(id) && id >= 0))
      return reject(label + '需要非空标识。');
    // Origin short names are unique ignoring case. Retain the original
    // spelling in the returned frames so it can be checked by the host.
    const key = String(id).trim().toLowerCase();
    if (ids.has(key)) return reject(label + '标识重复。');
    ids.add(key);
    const c = i % cols, r = Math.floor(i / cols);
    left[c] = Math.max(left[c], p.left);
    right[c] = Math.max(right[c], p.right);
    top[r] = Math.max(top[r], p.top);
    bottom[r] = Math.max(bottom[r], p.bottom);
  }

  // Treat both axes identically. Even if unlocked frames cannot fit, report
  // the reserved span as a strict lower bound for that page dimension.
  function axis(total, start, end, gap, lock, before, after, dim, name, near, far) {
    const n = before.length;
    const first = Math.max(start, before[0]), last = Math.max(end, after[n - 1]);
    const minGaps = before.slice(1).map((v, i) => {
      const required = after[i] + v + safety;
      // A sum such as 0.1 + 0.2 should fit a 0.3 mm gutter exactly.
      // Keep the tolerance local to this gutter, independent of page size.
      return required - gap <= 4 * Number.EPSILON * gap ? gap : required;
    });
    const gaps = auto ? minGaps : Array(n - 1).fill(gap);
    const origin = auto ? first : start;
    const sum = values => values.reduce((a, b) => a + b, 0);
    const reserved = origin + (auto ? last : end) + sum(gaps);
    const eps = 32 * Number.EPSILON * total;
    // Decimal millimetres can leave an apparent sliver of free space.
    const size = lock || (total - reserved > eps ? (total - reserved) / n : 0);
    const need = first + last + sum(minGaps) + n * size;
    const used = reserved + n * size;
    if (![used, need].every(Number.isFinite)) {
      errors.push('页面' + dim + '计算超出数值范围。');
      return {size: 0, need: 0, gaps: [], fits: false};
    }
    const fits = size > 0 && used <= total + eps;
    const fmt = x => Number(x.toPrecision(12));
    if (!size) errors.push('页面' + dim + '必须大于 ' + fmt(need) + ' mm 才能容纳绘图区。');
    else if (!fits) errors.push('锁定框' + dim + '后，页面' + dim + '至少需要 ' + fmt(need) + ' mm。');
    if (!auto) {
      if (first > start) errors.push(near + '边距至少需要 ' + fmt(first) + ' mm。');
      const spare = lock ? Math.max(0, total - used) + eps : 0;
      if (last > end + spare)
        errors.push(far + '边距至少需要 ' + fmt(last) + ' mm。');
      minGaps.forEach((g, i) => {
        if (g > gap)
          errors.push('第 ' + (i + 1) + '、' + (i + 2) + ' ' + name + '之间至少需要 ' + fmt(g) + ' mm。');
      });
    }
    const pos = [origin];
    if (fits) {
      for (let i = 0; i < n; ++i) {
        const edge = pos[i] + size;
        const next = edge + (gaps[i] || 0);
        // A positive lock can still disappear when added to an offset.
        // Never publish coincident edges as a valid layout.
        if (!Number.isFinite(next) || edge <= pos[i] || (gaps[i] > 0 && next <= edge)) {
          errors.push('页面' + dim + '方向的轴框或间距超出数值精度，请调整尺寸。');
          return {size, need, gaps, fits: false};
        }
        if (i + 1 < n) pos.push(next);
      }
    }
    return {size, need, gaps, fits, pos};
  }
  const x = axis(width, o.left, o.right, o.gapX, o.lockW, left, right, '宽', '列', '左', '右');
  const y = axis(height, o.top, o.bottom, o.gapY, o.lockH, top, bottom, '高', '行', '上', '下');
  Object.assign(result, {w: x.size, h: y.size, gapsX: x.gaps, gapsY: y.gaps,
                         needWidth: x.need, needHeight: y.need});
  if (x.fits && y.fits) {
    result.frames = panels.map((p, i) => ({id: p.id, x: x.pos[i % cols],
      y: y.pos[Math.floor(i / cols)], w: x.size, h: y.size}));
  }
  result.ok = errors.length === 0;
  return result;
}
if (typeof module !== 'undefined' && module.exports) module.exports = {planGrid};
