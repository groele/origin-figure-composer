'use strict';
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {find} = require('./axis-detect.js');

// Integer runs approximate raster strokes without canvas or a browser.
function paper(width, height, background = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = background;
    data[i + 3] = background === null ? 0 : 255;
  }
  function fill(x0, y0, x1, y1, color = 0) {
    const [r,g,b] = Array.isArray(color) ? color : [color,color,color];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const p = 4 * (y * width + x);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  function axes(x, y, right, bottom, closed = true, color = 0, width = 1) {
    fill(x, y, x + width - 1, bottom, color);
    fill(x, bottom, right, bottom + width - 1, color);
    if (closed) {
      fill(x, y, right, y + width - 1, color);
      fill(right, y, right + width - 1, bottom, color);
    }
  }
  return {width, height, data, fill, axes};
}

function plot(w, h, dark, closed) {
  const image = paper(w, h, dark ? 20 : 255);
  const {fill, axes} = image;
  const x = Math.round(w * .18), y = Math.round(h * .09);
  const right = Math.round(w * .92), bottom = Math.round(h * .82);
  const grid = dark ? 72 : 202, fg = dark ? 242 : 26;
  for (let i = 0; i <= 6; i++) {
    const a = Math.round(x + i * (right - x) / 6), b = Math.round(y + i * (bottom - y) / 6);
    fill(a, y, a, bottom, grid);
    fill(x, b, right, b, grid);
    fill(a, bottom, a, bottom + 6, fg);
    fill(x - 6, b, x, b, fg);
    // Long tick labels with small gaps between glyphs.
    for (let j = x - 14; j > 8; j -= 6) {
      fill(j - 3, b - 4, j, b - 4, fg);
      fill(j - 3, b + 4, j, b + 4, fg);
      fill(j, b - 4, j, b + 4, fg);
    }
    fill(a - 8, bottom + 13, a + 8, bottom + 13, fg);
  }
  for (let i = x + 1; i < right; i++) {
    const row = Math.round(y + (bottom - y) * (.5 + .3 * Math.sin(i / 55)));
    fill(i, row, i, row + 2, [33,100,172]);
  }
  axes(x, y, right, bottom, closed, fg);
  return {image, expected:{x, y, w:right - x, h:bottom - y}};
}

for (const [w, h] of [[320, 240], [600, 860], [1200, 740]]) {
  for (const dark of [false, true]) for (const closed of [false, true]) {
    const {image, expected} = plot(w, h, dark, closed);
    const before = image.data.slice();
    assert.deepEqual(find(image), expected, JSON.stringify({w,h,dark,closed}));
    assert.deepEqual(image.data, before);
  }
}

const thick = paper(600, 440);
thick.axes(96, 56, 510, 390, true, 45, 2);
thick.axes(0, 0, 599, 439); // unrelated outer border
assert.deepEqual(find(thick), {x:96.5, y:56.5, w:414, h:334});
const sparse = paper(420, 300, null);
sparse.axes(70, 40, 380, 260, false, 123);
sparse.fill(230, 260, 230, 260, 255);
sparse.fill(70, 182, 70, 182, 255);
assert.deepEqual(find(sparse), {x:70, y:40, w:310, h:220});

for (const value of [undefined, {}, paper(20, 200), {width:120, height:100, data:new Uint8Array(3)},
                     paper(180, 200, 0), paper(240, 200), paper(200, 200, null)]) {
  assert.equal(find(value), null);
}
for (const inset of [0, 2, 8]) {
  const edge = paper(600, 440);
  edge.axes(inset, inset, 599 - inset, 439 - inset);
  assert.equal(find(edge), null);
}
const bars = paper(300, 280);
bars.fill(54, 52, 230, 224);
assert.equal(find(bars), null);
const cross = paper(540, 480);
cross.fill(200, 22, 200, 410);
cross.fill(40, 280, 520, 280);
assert.equal(find(cross), null);
const pale = paper(540, 480);
pale.axes(90, 60, 480, 400, true, 190);
assert.equal(find(pale), null);
const double = paper(1000, 500);
double.axes(80, 50, 460, 450);
double.axes(560, 50, 940, 450);
assert.equal(find(double), null);
console.log('Passed light, dark and transparent axes, grids, labels, curves and ambiguous image rejection.');

// Optional smoke benchmark. Absolute timings are machine-dependent.
if (process.argv.includes('--bench')) {
  for (const [w, h] of [[320, 240], [800, 600], [1200, 800], [1200, 1200]]) {
    const {image, expected} = plot(w, h, false, true);
    for (let i = 0; i < 5; i++) find(image);
    const times = [];
    for (let i = 0; i < 30; i++) {
      const start = performance.now();
      const box = find(image);
      times.push(performance.now() - start);
      assert.deepEqual(box, expected);
    }
    times.sort((a, b) => a - b);
    console.log(w + 'x' + h, 'median ms', ((times[14] + times[15]) / 2).toFixed(2),
                'p95 ms', times[28].toFixed(2));
  }
}
