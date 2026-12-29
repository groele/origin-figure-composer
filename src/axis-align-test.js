'use strict';
const assert = require('node:assert/strict');
const {apply, valid} = require('./axis-align.js');

function close(a, b) {
  assert.ok(Math.abs(a - b) <= 1e-9, a + ' != ' + b);
}
function panel(id, area, photo, axis, fit = 'contain') {
  const slot = Object.freeze({photo:Object.freeze(photo), axis:Object.freeze(axis), fit});
  const source = fit === 'cover' ? {x:50,y:10,w:70,h:80} : null;
  return {id, area, slot, source, box:{...area}};
}
const photo = {w:1000, h:600};
const axis = {x:100, y:100, w:800, h:400, textPx:20};
const area = {x:10, y:20, w:80, h:100};
const first = () => panel('A', area, photo, axis);
const second = () => panel('B', {x:100,y:220,w:200,h:80}, {w:600,h:800},
                           {x:100,y:0,w:400,h:600,textPx:25});

assert.ok(valid(axis, photo));
assert.ok(valid({x:998,y:598,w:2,h:2}, photo));
assert.ok(valid({x:0,y:0,w:1000,h:600,textPx:600}, photo));
assert.ok(valid({x:.25,y:.75,w:999.75,h:599.25,textPx:1}, photo));
assert.ok(valid({...axis, textPx:17.25}, photo));
for (const invalid of [null, [], {}, Object.create(axis), {x:0,y:0,h:5},
  ...[{w:1.999}, {h:0}, {x:NaN}, {y:Infinity}, {w:'3'}, {x:-.001}, {y:-1},
      {x:200.001}, {y:200.001}, {textPx:null}, {textPx:undefined}, {textPx:'10'},
      {textPx:0.999}, {textPx:Infinity}, {textPx:600.001}, {caption:'private'}]
    .map(patch => ({...axis, ...patch}))]) {
  assert.equal(valid(invalid, photo), false);
}
for (const p of [null, {}, {w:1000,h:599.3}, {w:Infinity,h:600}]) assert.equal(valid(axis, p), false);

// Different source pixel densities, page positions and cell dimensions.
const pair = [first(), second()];
const report = apply(pair, 'width');
assert.deepEqual(report, {mode:'width',count:2,active:true,issues:[],
  deltaWidthMm:0,deltaHeightMm:40,deltaTextMm:1.5});
assert.deepEqual(pair[0].box, {x:25,y:75,w:50,h:30});
assert.deepEqual(pair[1].box, {x:110,y:220,w:60,h:80});
assert.deepEqual(pair[0].axisMm, {x:30,y:80,w:40,h:20});
assert.deepEqual(pair[1].axisMm, {x:120,y:220,w:40,h:60});
assert.equal(pair[0].textMm, 1);
assert.equal(pair[1].textMm, 2.5);
assert.deepEqual(apply(pair, 'width'), report);
assert.equal(apply(pair, 'height').deltaHeightMm, 0);
assert.equal(apply(pair, 'text').deltaTextMm, 0);

// Left and right limiting edges can belong to different photos.
const wide = {x:0,y:0,w:170,h:300};
const mixedEdges = [
  panel('A', wide, {w:130,h:100}, {x:10,y:10,w:90,h:80}),
  panel('B', wide, {w:150,h:100}, {x:50,y:10,w:90,h:80}),
];
assert.equal(apply(mixedEdges, 'width').active, true);
close(mixedEdges[0].axisMm.w, 90);
close(mixedEdges[0].box.x + mixedEdges[0].box.w, 170);
close(mixedEdges[1].box.x, 0);

const noText = () => panel('X', area, photo, {x:1,y:1,w:700,h:500});
const partial = [first(), noText()];
assert.equal(apply(partial, 'width').deltaTextMm, null);
assert.equal(partial[1].textMm, null);
const ignored = [
  panel('C', area, photo, axis, 'cover'),
  panel('D', area, photo, null),
  panel('E', area, null, axis),
  panel('F', area, photo, {x:-1}, 'cover'),
  panel('G', area, photo, {x:0,y:0,w:800,h:600}, 'cover'),
];
const pristine = structuredClone(ignored);
ignored.forEach(Object.freeze);
for (const mode of ['width','height','text']) {
  const f = first(), ref = first();
  assert.deepEqual(apply([f, ...ignored], mode), apply([ref], mode));
  assert.deepEqual(f, ref);
  assert.deepEqual(ignored, pristine);
}
const inactive = [Object.freeze(first()), ...ignored];
assert.deepEqual(apply(inactive, 'off'), {mode:'off',count:1,active:false,issues:[],
  deltaWidthMm:0,deltaHeightMm:0,deltaTextMm:null});

function refused(frames, mode, message) {
  const before = structuredClone(frames);
  const result = apply(frames, mode);
  assert.equal(result.active, false);
  assert.match(result.issues.join(' '), message);
  assert.deepEqual(frames, before);
}
refused(ignored, 'width', /标定/);
refused([], 'height', /标定/);
refused([first(), noText()], 'text', /X.*文字/);
refused([first(), panel('B', area, photo, {...axis,w:1})], 'width', /B.*标定/);
refused([first(), panel('B', {...area,h:0}, photo, axis)], 'width', /B.*区域/);
refused([first()], 'other', /方式/);
refused([first(), panel('B', {x:0,y:0,w:Number.MIN_VALUE,h:1}, photo, axis)], 'width', /精度/);

// Independent geometric invariants, including envelope centering and maximality.
let seed = 816231;
function integer(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor(seed / 2**32 * n);
}
function randomFrame(_, i) {
  const w = 2 + integer(4095), h = 2 + integer(4095);
  const x = integer((w-2)*4 + 1)/4, y = integer((h-2)*4 + 1)/4;
  const a = {x, y, w:2 + integer((w-x-2)*4 + 1)/4, h:2 + integer((h-y-2)*4 + 1)/4,
             textPx:1 + integer((h-1)*4 + 1)/4};
  const cell = {x:integer(50000)/100, y:integer(50000)/100,
                w:.1 + integer(30000)/100, h:.1 + integer(30000)/100};
  return panel(String.fromCharCode(65+i), cell, {w,h}, a);
}
function checkGroup(frames, mode) {
  const report = apply(frames, mode);
  assert.equal(report.active, true);
  assert.equal(report.count, frames.length);
  const minW = Math.min(...frames.map(f => f.area.w));
  const minH = Math.min(...frames.map(f => f.area.h));
  const f0 = frames[0];
  const anchorX = f0.axisMm.x - f0.area.x;
  const anchorY = f0.area.y + f0.area.h - (f0.axisMm.y + f0.axisMm.h);
  let left = 0, right = 0, top = 0, bottom = 0;
  for (const {area:a, slot, box:b, source, axisMm:r, textMm} of frames) {
    const {photo:p, axis:m} = slot;
    const scale = b.w / p.w;
    close(b.h, p.h * scale);
    close(r.w, m.w * scale);
    close(r.h, m.h * scale);
    close(r.x, b.x + m.x * scale);
    close(r.y, b.y + m.y * scale);
    close(textMm, m.textPx * scale);
    close(r.x - a.x, anchorX);
    close(a.y + a.h - (r.y + r.h), anchorY);
    assert.deepEqual(source, {x:0,y:0,w:p.w,h:p.h});
    assert.ok(b.x >= a.x && b.y >= a.y);
    assert.ok(b.x + b.w <= a.x + a.w + 1e-9 && b.y + b.h <= a.y + a.h + 1e-9);
    left = Math.max(left, r.x - b.x);
    right = Math.max(right, b.x + b.w - r.x);
    top = Math.max(top, r.y + r.h - b.y);
    bottom = Math.max(bottom, b.y + b.h - r.y - r.h);
  }
  close(anchorX - left, minW - anchorX - right);
  close(anchorY - bottom, minH - anchorY - top);
  close(Math.min(minW - left - right, minH - top - bottom), 0);
  function delta(values) { return Math.max(...values) - Math.min(...values); }
  close(report.deltaWidthMm, delta(frames.map(f => f.axisMm.w)));
  close(report.deltaHeightMm, delta(frames.map(f => f.axisMm.h)));
  close(report.deltaTextMm, delta(frames.map(f => f.textMm)));
  assert.equal(report[{width:'deltaWidthMm',height:'deltaHeightMm',text:'deltaTextMm'}[mode]], 0);
}
let placements = 0;
for (let i = 0; i < 768; i++) {
  const frames = Array.from({length:i%26+1}, randomFrame);
  for (const mode of ['width', 'height', 'text']) {
    checkGroup(frames, mode);
    placements += frames.length;
  }
}
console.log('Axis alignment passed: seed 816231, 2304 groups, ' + placements +
            ' placements, shared anchors, maximal fit and crop exclusion.');
