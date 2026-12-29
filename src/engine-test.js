'use strict';
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {planGrid} = require('./engine.js');

const panels = n => Array.from({length:n}, (_, i) =>
  ({id:'p' + i, left:11, right:2, top:2, bottom:7}));
const base = {width:180, height:96, rows:2, cols:3, left:14, right:4, top:6, bottom:10,
  gapX:18, gapY:16, safety:3, auto:true, lockW:0, lockH:0, panels:panels(6)};
const run = change => planGrid({...base, ...change});
let count = 0;
function test(name, check) {
  check();
  console.log('✓', name);
  count++;
}
function bad(o) {
  const a = planGrid(o);
  assert.equal(a.ok, false);
  assert.ok(a.errors.length && a.errors.every(s => typeof s === 'string' && s));
  assert.ok([a.w, a.h, a.needWidth, a.needHeight, ...a.gapsX, ...a.gapsY].every(Number.isFinite));
}
test('default 2 × 3 and exact fit', () => {
  const a = run();
  assert.ok(a.ok);
  assert.deepEqual(a.frames.map(({x,y}) => [x,y]), [[14,6],[74,6],[134,6],[14,54],[74,54],[134,54]]);
  assert.equal(a.w,42);
  assert.equal(a.h,32);
  assert.deepEqual(run({lockW:42,lockH:32}), a);
  assert.deepEqual(run({auto:false}),a);
});
const wide = panels(6);
wide[2].left = 22;
test('automatic reflow and required dimensions', () => {
  const a = run({panels:wide});
  assert.ok(a.ok);
  assert.deepEqual([a.w,a.h,a.gapsX,a.gapsY],[39,32,[18,27],[16]]);
  const b = run({panels:wide,lockW:42,lockH:36});
  assert.equal(b.ok,false);
  assert.deepEqual([b.needWidth,b.needHeight,b.frames],[189,104,[]]);
  assert.ok(run({panels:wide,lockW:42,lockH:36,width:189,height:104}).ok);
});
test('manual conflicts leave geometry unchanged', () => {
  const a = run({panels:wide,auto:false});
  assert.equal(a.ok,false);
  assert.equal(a.needWidth,189);
  assert.deepEqual(a.frames,run().frames);
});
test('one cell, no safety on outer edges, surplus at right and bottom', () => {
  const a = run({panels:panels(1), rows:1,cols:1,left:1,top:1,right:1,bottom:1,lockW:12,lockH:15,safety:500});
  assert.ok(a.ok);
  assert.deepEqual(a.frames,[{id:'p0',x:11,y:2,w:12,h:15}]);
  assert.deepEqual([a.needWidth,a.needHeight,a.gapsX,a.gapsY],[25,24,[],[]]);
});
test('zero and negative usable dimensions', () => {
  bad({...base,width:54});
  bad({...base,height:31});
  bad({...base,width:0.8,left:0.1,right:0.7,cols:1,rows:1,
       panels:[{...base.panels[0],left:0,right:0}]});
  assert.equal(run({width:45}).needWidth,54);
});
test('decimal locks and partial last row', () => {
  const a = run({width:54.3,height:32.6,lockW:0.1,lockH:0.3,panels:panels(5)});
  assert.ok(a.ok);
  assert.equal(a.frames.length,5);
});
test('decimal gutter budget stays unchanged across automatic and manual modes', () => {
  const p = panels(2);
  p[0].right = 0.1;
  p[1].left = 0.2;
  const o = {panels:p, rows:1, cols:2, gapX:0.3, safety:0};
  const a = run(o);
  assert.ok(a.ok);
  assert.deepEqual(a.gapsX, [0.3]);
  assert.deepEqual(a, run({...o,auto:false}));
  assert.equal(run({...o,auto:false,gapX:0.2999}).ok, false);
});
test('manual checks detect local conflicts even on oversized pages', () => {
  const o = {...base,width:1e18,lockW:42,auto:false};
  bad({...o,left:10});
  bad({...o,gapX:15});
  bad({...o,right:1,lockW:0});
  assert.ok(planGrid(o).ok);
});
test('positive lengths must produce distinct, finite frame coordinates', () => {
  for (const change of [{lockW:1e-16}, {lockH:Number.MIN_VALUE}]) {
    const p = run(change);
    assert.equal(p.ok,false);
    assert.deepEqual(p.frames,[]);
  }
  const p = panels(2);
  p[0].right = p[1].left = 0;
  bad({...base,panels:p,rows:1,cols:2,gapX:Number.MIN_VALUE,safety:0});
});
test('reject case-insensitive duplicates without changing supplied identifiers', () => {
  const p = panels(2);
  p[0].id = 'GraphA';
  assert.equal(run({panels:p}).frames[0].id, 'GraphA');
  p[1].id = 'grapha';
  bad({...base,panels:p});
});
test('malformed, non-finite, missing, overflow, duplicates and oversized grid', () => {
  for (const o of [null,{},undefined,[],5,'abc']) bad(o);
  for (const key of Object.keys(base)) {
    for (const v of [undefined, null, -1, Infinity, NaN, '1']) bad({...base,[key]:v});
  }
  for (const p of [[],panels(7),[null],Array(2),[...panels(1),...panels(1)]]) bad({...base,panels:p});
  for (const id of ['', '  ', null, NaN, -1, {}, true]) bad({...base,panels:[{...base.panels[0],id}]});
  for (const k of ['left','right','top','bottom']) {
    for (const v of ['1',-1,NaN,Infinity]) bad({...base,panels:[{...base.panels[0],[k]:v}]});
  }
  for (const o of [{rows:9},{cols:9},{cols:1.5},{rows:0},{gapX:Number.MAX_VALUE},{lockH:Number.MAX_VALUE}])
    bad({...base,...o});
});
test('deterministic, never modifies inputs', () => {
  const before = JSON.stringify(base);
  const a = run();
  a.frames[0].x = -10;
  assert.deepEqual(run(),run());
  assert.equal(run().frames[0].x,14);
  assert.equal(JSON.stringify(base),before);
});
test('8 × 8 grid benchmark (informational)', () => {
  const large = {...base,width:600,height:500,rows:8,cols:8,panels:panels(64)};
  let sum = 0;
  const t = performance.now();
  for (let i = 0; i < 10000; ++i) sum += planGrid(large).frames.length;
  console.log('10,000 layouts:',(performance.now() - t).toFixed(1),'ms');
  assert.equal(sum,640000);
});
console.log(count, 'groups passed');
