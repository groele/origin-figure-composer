'use strict';
const assert = require('node:assert/strict');
const {inspect, fontAdvice} = require('./proof.js');
const {dimensions} = require('./mosaic-export.js');

const state = {width:180, height:120, dpi:300, pt:9};
const empty = {id:'Q', x:120, y:4, w:50, h:80, slot:{photo:null, caption:''}, tag:''};
const aligned = {
  id:'D', x:4, y:4, w:60, h:80,
  box:{x:8.6, y:20, w:50.8, h:25.4}, source:{x:0, y:0, w:600, h:300},
  slot:{photo:{w:600, h:300}, fit:'contain', caption:''}, tag:'(a)'
};
const crop = {
  id:'Z', x:68, y:4, w:44, h:80,
  box:{x:68, y:8, w:44, h:44}, source:{x:200, y:0, w:400, h:400},
  slot:{photo:{w:800, h:400}, fit:'cover', caption:'Private caption'}, tag:'(b)'
};
const scene = {frames:[aligned, crop, empty], issues:['Private problem']};
const report = inspect(state, scene);
assert.equal(report.format, 'OFC-proof-1');
assert.deepEqual(report.pageMm, {w:180, h:120});
assert.deepEqual(report.targetPx, {w:2126, h:1417});
assert.equal(report.targetDpi, 300);
assert.deepEqual(report.panels[0], {
  id:'D', frameMm:{x:4,y:4,w:60,h:80}, imageMm:{x:8.6,y:20,w:50.8,h:25.4},
  requiredPx:{w:600,h:300}, dpi:300, visiblePercent:100, labelPt:9, captionPt:null,
  missing:false, cropped:false, lowDpi:false
});
assert.deepEqual(report.panels[1].requiredPx, {w:520,h:520});
assert.equal(report.panels[1].visiblePercent, 50);
assert.equal(report.panels[1].captionPt, 9);
assert.equal(report.panels[1].lowDpi, true);
assert.equal(report.panels[1].cropped, true);
assert.ok(Math.abs(report.panels[1].dpi - 400 * 25.4 / 44) < 1e-10);
assert.deepEqual(report.summary, {total:3, placed:2, missing:1, cropped:1, lowDpi:1,
  minDpi:report.panels[1].dpi, layoutIssues:1});
assert.deepEqual(report.panels[2], {
  id:'Q', frameMm:{x:120,y:4,w:50,h:80}, imageMm:null, requiredPx:null,
  dpi:null, visiblePercent:null, labelPt:null, captionPt:null,
  missing:true, cropped:false, lowDpi:false
});
assert.equal(inspect(state, {frames:[empty]}).summary.minDpi, null);
assert.equal(inspect(state, {frames:[]}).summary.total, 0);

// The original, hidden pictures, arbitrary nested fields and error messages
// must never be copied into a report, even through a shared object reference.
const privateState = {...state, slots:[{name:'Private spare'}]};
const privateScene = structuredClone(scene);
const first = privateScene.frames[0];
first.slot.photo.name = 'Private filename';
first.slot.photo.url = 'blob:Private.url';
first.slot.photo.file = {toJSON() { throw new Error('Report accessed a file'); }};
first.box.private = first; // cyclic on purpose
first.source.path = 'Private path';
first.tag = 'Private label';
first.slot.fit = 'cover'; // full visible image, despite cover mode
const shared = inspect(privateState, privateScene);
assert.deepEqual(JSON.parse(JSON.stringify(shared)), report);
assert.ok(!JSON.stringify(shared).includes('Private'));
assert.equal(first.box.private, first);
assert.notEqual(shared.panels[0].imageMm, first.box);
assert.equal(inspect(state, scene).panels[1].dpi, report.panels[1].dpi);
assert.throws(() => inspect(state, {frames:[{...empty, id:'Private filename'}]}), TypeError);
assert.throws(() => inspect({...state, pt:'Private text'}, scene), TypeError);
assert.throws(() => inspect(state, {frames:[{...empty, x:'Private path'}]}), TypeError);

// Distinguish near-equality caused by an arithmetic round trip from a real
// deficit. The test deliberately puts the limiting dimension on the y axis.
function edge(w,h) {
  const box = {...aligned.box, w, h};
  const source = {...aligned.source, w:600 - 1e-13};
  return inspect(state, {frames:[{...aligned, box, source}]}).panels[0];
}
const exact = edge(50.8 + 1e-14, 25.4);
assert.equal(exact.lowDpi, false);
assert.equal(exact.cropped, false);
assert.equal(exact.dpi, 300);
assert.equal(exact.visiblePercent, 100);
assert.deepEqual(exact.requiredPx, {w:600, h:300});
const short = edge(50.8, 25.400001);
assert.equal(short.lowDpi, true);
assert.ok(short.dpi < 300 && short.dpi > 299.99);
assert.deepEqual(short.requiredPx, {w:600, h:301});
for (const dpi of [96, 150, 300, 600, 1200]) {
  const s = {width:85, height:115, dpi, pt:9};
  const r = inspect(s, scene);
  const size = dimensions(s.width, s.height, dpi);
  assert.deepEqual(r.targetPx, {w:size.width, h:size.height});
  assert.equal(r.panels[0].dpi, 300);
  assert.equal(r.panels[0].lowDpi, dpi > 300);
}
// Independently scaled panels simulate different preview modes, including
// equal glyph heights. Their source font recommendations must not change.
for(const scale of [0.25, 1, 2, 5]){
  const panels=[
    {id:'A',textMm:2,axisMm:{w:50,h:32}},
    {id:'B',textMm:scale,axisMm:{w:40*scale,h:12*scale}},
    {id:'C',textMm:null}
  ];
  const byWidth=fontAdvice({panels},'A');
  assert.equal(byWidth.target,'width');
  assert.ok(Math.abs(byWidth.factors.B-1.6)<1e-12);
  assert.equal(byWidth.factors.C,undefined);
  assert.equal(fontAdvice({panels},'A','height').factors.B,0.75);
  assert.equal(fontAdvice({panels},'C').reference,'A');
  assert.equal(fontAdvice({panels:panels.slice(1)},'A'),null);
}
console.log('Passed print proof geometry, DPI thresholds, privacy and font corrections across scales.');
