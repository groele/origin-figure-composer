// Row-major, axis-frame layouts in millimetres. A panel may span cells,
// including their internal gutters. A dot reserves an unoccupied cell.
const Mosaic = (() => {
  'use strict';

  const templates = Object.freeze([
    {name: '主图居左', pattern: 'AAB/AAC'},
    {name: '主图居右', pattern: 'ABB/CBB'},
    {name: '左右对照', pattern: 'AB'},
    {name: '上下对照', pattern: 'A/B'},
    {name: '三图横排', pattern: 'ABC'},
    {name: '三图竖排', pattern: 'A/B/C'},
    {name: '上宽下双', pattern: 'AA/BC'},
    {name: '上双下宽', pattern: 'AB/CC'},
    {name: '四联方阵', pattern: 'AB/CD'},
    {name: '左一右三', pattern: 'AAAB/AAAC/AAAD'},
    {name: '上一下三', pattern: 'AAA/BCD'},
    {name: '上三下二', pattern: 'AABBCC/.DDEE.'},
    {name: '上四下宽', pattern: 'AB/CD/EE'},
    {name: '六联横版', pattern: 'ABC/DEF'},
    {name: '六联竖版', pattern: 'AB/CD/EF'},
    {name: '七联主图', pattern: 'AABC/AABC/DEFG'},
    {name: '八联横版', pattern: 'ABCD/EFGH'},
    {name: '九联方阵', pattern: 'ABC/DEF/GHI'},
    {name: '四图横条', pattern: 'ABCD'},
    {name: '四图竖条', pattern: 'A/B/C/D'}
  ].map(Object.freeze));

  const validCount = n => Number.isInteger(n) && n >= 1 && n <= 8;
  const length = n => Number.isFinite(n) && n >= 0;

  function grid(rows, cols, count) {
    if (!validCount(rows) || !validCount(cols) || !Number.isInteger(count) ||
        count < 1 || count > Math.min(26, rows * cols)) return '';
    const cells = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, count).padEnd(rows * cols, '.');
    return Array.from({length:rows}, (_, i) => cells.slice(i * cols, (i + 1) * cols)).join('/');
  }

  function plan(options) {
    const result = {ok:false, errors:[], frames:[], rows:0, cols:0};
    const reject = text => { result.errors.push(text); return result; };
    if (!options || typeof options !== 'object' || Array.isArray(options))
      return reject('请输入页面和排版参数。');
    const {width,height,margin,gap,pattern} = options;
    if (!length(width) || !length(height) || !width || !height)
      return reject('页面宽度和高度必须是有限正数。');
    if (!length(margin) || !length(gap))
      return reject('页边距与间距必须是非负有限数。');
    if (typeof pattern !== 'string' || !pattern.trim())
      return reject('请输入区域布局，例如 AAB/AAC。');

    const lines = pattern.trim().split(/\r\n?|\n|\//);
    const rows = lines.length, cols = lines[0].length;
    if (!validCount(rows) || !validCount(cols))
      return reject('布局最多支持 8 行 8 列，每行至少一格。');
    if (lines.some(line => line.length !== cols))
      return reject('各行格数必须相同，空位请用半角点号补齐。');
    result.rows = rows;
    result.cols = cols;
    const areas = new Map();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = lines[r][c];
        if (id === '.') continue;
        if (id < 'A' || id > 'Z')
          return reject('第 ' + (r+1) + ' 行第 ' + (c+1) + ' 列仅可填写大写字母 A–Z 或半角点号。');
        if (!areas.has(id)) areas.set(id, {top:r, bottom:r, left:c, right:c, count:0});
        const area = areas.get(id);
        area.bottom = r;
        area.left = Math.min(area.left,c);
        area.right = Math.max(area.right,c);
        area.count++;
      }
    }
    if (!areas.size) return reject('至少需要一个字母标记的面板。');
    // Every identifier must occupy its full bounding rectangle. This also
    // rules out holes, disconnected islands and L-shaped assignments.
    for (const [id,a] of areas) {
      if (a.count !== (a.bottom-a.top+1) * (a.right-a.left+1))
        result.errors.push('面板 ' + id + ' 必须占据一个连续矩形。');
    }
    if (result.errors.length) return result;

    function axis(total, count, dim) {
      const space = total - (2 * margin + (count-1) * gap);
      const eps = 32 * Number.EPSILON * total;
      if (space <= eps || !Number.isFinite(space)) {
        result.errors.push('页面' + dim + '不足，请减小边距或间距。');
        return null;
      }
      const cell = space / count;
      const starts = [], ends = [];
      for (let i = 0; i < count; i++) {
        const start = margin + i * cell + i * gap;
        const end = start + cell;
        if (!Number.isFinite(end) || end <= start ||
            (i > 0 && gap > 0 && start <= ends[i-1]) ||
            (i === count-1 && margin > 0 && end >= total)) {
          result.errors.push('页面' + dim + '方向的间距或尺寸超出数值精度。');
          return null;
        }
        starts.push(start);
        ends.push(end);
      }
      return {starts, span:(first,last) => cell * (last-first+1) + gap * (last-first)};
    }

    const xAxis = axis(width, cols, '宽');
    const yAxis = axis(height, rows, '高');
    if (!xAxis || !yAxis) return result;
    const frames = [];
    for (const [id,a] of areas) {
      const x = xAxis.starts[a.left], y = yAxis.starts[a.top];
      const w = xAxis.span(a.left,a.right), h = yAxis.span(a.top,a.bottom);
      if (!Number.isFinite(x+w) || !Number.isFinite(y+h))
        return reject('面板 ' + id + ' 的尺寸超出数值范围。');
      // Permit cancellation noise at an exact 0.1 mm boundary.
      if (0.1 - w > 32 * Number.EPSILON * width ||
          0.1 - h > 32 * Number.EPSILON * height)
        return reject('面板 ' + id + ' 的宽高均需至少 0.1 mm，请调整页面或间距。');
      frames.push({id,x,y,w,h});
    }
    result.frames = frames;
    result.ok = true;
    return result;
  }

  return Object.freeze({plan, templates, grid});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Mosaic;
