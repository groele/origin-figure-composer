'use strict';
// Run with node property-test.js. No external modules or browser required.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, 'engine.js'), 'utf8');
const planGrid = vm.runInNewContext(source + '\n;planGrid;', {}, {filename: 'engine.js'});
const seed = 0x193abe3;
let state = seed, calls = 0, scenario = '';
function randomInt(limit) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return (state >>> 0) % limit;
}
function near(actual, expected, key) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-7,
    scenario + ' ' + key + ': ' + actual + ' != ' + expected);
}
function run(o, expected = true) {
  const before = JSON.stringify(o);
  const result = planGrid(o);
  calls++;
  assert.equal(JSON.stringify(o), before, scenario + ' input mutation');
  assert.equal(result.ok, expected, scenario + ' ' + JSON.stringify(result.errors));
  assert.ok(Array.isArray(result.errors));
  if (expected) assert.equal(result.errors.length, 0);
  else assert.ok(result.errors.length > 0 && result.errors.every(
    x => typeof x === 'string' && /[\u4e00-\u9fff]/.test(x)), scenario + ' missing Chinese message');
  return result;
}
function geometry(o, p) {
  const {frames:f, w, h} = p;
  assert.ok(w > 0 && h > 0 && f.length === o.panels.length);
  const max = (k, dim, i) => Math.max(...o.panels.map((v, j) =>
    (dim === 'x' ? j % o.cols : Math.floor(j / o.cols)) === i ? v[k] : 0));
  const extra = (base, reserve) => o.auto ? Math.max(base, reserve) : base;
  const firstX = extra(o.left, max('left','x',0));
  const firstY = extra(o.top, max('top','y',0));
  const lastX = o.width - extra(o.right, max('right','x',o.cols-1));
  const lastY = o.height - extra(o.bottom, max('bottom','y',o.rows-1));
  near(f[0].x, firstX, 'left edge');
  near(f[0].y, firstY, 'top edge');
  assert.equal(p.gapsX.length, o.cols-1);
  assert.equal(p.gapsY.length, o.rows-1);
  if (o.lockW) near(w, o.lockW, 'locked width');
  else near(f.at(-1).x+w, lastX, 'right edge');
  if (o.lockH) near(h, o.lockH, 'locked height');
  else near(f.at(-1).y+h, lastY, 'bottom edge');
  f.forEach((a,i) => {
    const t = o.panels[i], c = i % o.cols, r = Math.floor(i/o.cols);
    assert.equal(a.id, t.id, scenario + ' id');
    near(a.x, f[c].x, 'col x');
    near(a.y, f[r*o.cols].y, 'row y');
    near(a.w, w, 'equal width');
    near(a.h, h, 'equal height');
    assert.ok(a.x - t.left >= -1e-7 && a.y - t.top >= -1e-7 &&
      a.x + w + t.right <= o.width+1e-7 && a.y + h + t.bottom <= o.height+1e-7,
      scenario + ' page clip ' + i);
    if (c) {
      const dx = a.x - f[i-1].x - w;
      near(dx, p.gapsX[c-1], 'gap X readback');
      near(dx, extra(o.gapX,max('right','x',c-1)+max('left','x',c)+o.safety),'gap X');
    }
    if (r) {
      const dy = a.y - f[i-o.cols].y - h;
      near(dy, p.gapsY[r-1], 'gap Y readback');
      near(dy, extra(o.gapY,max('bottom','y',r-1)+max('top','y',r)+o.safety),'gap Y');
    }
  });
}
function transpose(o) {
  const panels = [];
  o.panels.forEach((v,i) => {
    panels[(i%o.cols)*o.rows+Math.floor(i/o.cols)] =
      {id:v.id,left:v.top,right:v.bottom,top:v.left,bottom:v.right};
  });
  return {...o, rows:o.cols, cols:o.rows, width:o.height, height:o.width,
    left:o.top, right:o.bottom, top:o.left, bottom:o.right, gapX:o.gapY,
    gapY:o.gapX, lockW:o.lockH, lockH:o.lockW, panels};
}
scenario = '180x96 mm';
const sample = {width:180,height:96,rows:2,cols:3,left:14,right:4,top:6,bottom:10,
  gapX:18,gapY:16,safety:3,auto:true,lockW:0,lockH:0,
  panels:Array.from({length:6}, (_, i) => ({id:'p'+i,left:11,right:2,top:2,bottom:7}))};
const standard = run(sample);
geometry(sample,standard);
near(standard.w,42,'standard width');
near(standard.h,32,'standard height');
const changed = structuredClone(sample);
changed.panels[2].left = 22;
run({...changed,auto:false},false);
const flex = run(changed);
near(flex.w,39,'changed width');
near(flex.h,32,'changed height');
geometry(changed, flex);
near(run({...changed,lockW:42},false).needWidth,189,'required page width');
run({...changed,lockW:42,width:189});
run({...sample,cols:9,panels:Array.from({length:18},(_,id)=>({...sample.panels[0],id}))},false);
run({...sample,width:0},false);
run({...sample,width:10},false);
assert.equal(run({...sample,panels:sample.panels.slice(1)}).frames.length,5);
run({...sample,panels:[]},false);
run({...sample,panels:sample.panels.map(v=>({...v,id:'same'}))},false);
scenario = 'no safety outside the page';
const single = {...sample,cols:1,rows:1,left:0,right:0,top:0,bottom:0,
  panels:[sample.panels[0]],safety:12};
geometry(single, run(single));
const fixed = {...single,left:11,top:2,auto:false,lockW:80,lockH:37};
geometry(fixed, run(fixed));
run({...fixed,lockW:0},false);
run({...fixed,lockH:0},false);

scenario = "decimal cancellation leaves no printable area";
run({...single,width:0.8,left:0.1,right:0.7,panels:[{id:1,left:0,right:0,top:0,bottom:0}]},false);
const cases = 256;
for (let i = 0; i < cases; i++) {
  scenario = 'seed ' + seed + ' case ' + i;
  const rows = Math.floor(i/8)%8+1, cols = i%8+1;
  const mm = () => randomInt(81)/10;
  const o = {width:cols*36+mm(),height:rows*35+mm(),rows,cols,
    left:mm(),right:mm(),top:mm(),bottom:mm(),gapX:mm(),gapY:mm(),
    safety:randomInt(21)/10,auto:true,lockW:0,lockH:0,
    panels:Array.from({length:rows*cols},(_,j)=>({id:'cell_'+j,left:mm(),right:mm(),top:mm(),bottom:mm()}))};
  const p = run(o);
  geometry(o,p);
  // A second calculation in integer tenths of a millimetre catches drift
  // in decimal margin sums and does not reuse the engine's formulas.
  const tenths = v => Math.round(v * 10);
  const scaled = {...o, panels:o.panels.map(({id,left,right,top,bottom}) =>
    ({id,left:tenths(left),right:tenths(right),top:tenths(top),bottom:tenths(bottom)}))};
  for (const key of ['width','height','left','right','top','bottom','gapX','gapY','safety'])
    scaled[key] = tenths(o[key]);
  const scaledPlan = run(scaled);
  p.frames.forEach((frame, j) => {
    for (const k of ['x','y','w','h']) near(scaledPlan.frames[j][k], frame[k] * 10, 'scaled ' + k);
  });
  assert.equal(JSON.stringify(p),JSON.stringify(run(o)),scenario + ' nondeterministic');
  const q = run(transpose(o));
  p.frames.forEach((a,j) => {
    const b = q.frames[(j%cols)*rows + Math.floor(j/cols)];
    assert.equal(a.id,b.id);
    near(a.w,b.h,'transposed w');
    near(a.h,b.w,'transposed h');
    near(a.x,b.y,'transposed x');
    near(a.y,b.x,'transposed y');
  });
  const locked = {...o,lockW:p.w*0.75,lockH:p.h*0.9};
  geometry(locked, run(locked));
  near(run({...o,lockW:p.w+1},false).needWidth, o.width+cols,'width deficit');
  near(run({...o,lockH:p.h+1},false).needHeight, o.height+rows,'height deficit');
  const resized = run({...o,width:o.width+cols*2.5});
  near(resized.w,p.w+2.5,'width response');
  near(resized.h,p.h,'height independence');
  const manual = {...o,auto:false,left:8,right:8,top:8,bottom:8,gapX:18,gapY:18};
  geometry(manual,run(manual));
}
console.log('OK: seed=' + seed + ', ' + cases + ' generated layouts (all 1..8 x 1..8), ' + calls + ' planner calls.');
