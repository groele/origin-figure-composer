'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Mosaic = require('./mosaic.js');

const base = Object.freeze({width:180,height:96,margin:6,gap:6,pattern:'AAB/AAC'});
function expectOk(o) {
  const p = Mosaic.plan(o);
  assert.equal(p.ok,true,JSON.stringify([o,p.errors]));
  assert.deepEqual(p.errors,[]);
  assert.ok(p.frames.length >= 1 && p.frames.length <= 26);
  return p;
}
function expectError(o) {
  const p = Mosaic.plan(o);
  assert.equal(p.ok,false,JSON.stringify(o));
  assert.ok(p.errors.length && p.errors.every(e => typeof e === 'string' && /[\u4e00-\u9fff]/.test(e)));
  assert.deepEqual(p.frames,[]);
}
function close(a,b) {
  assert.ok(Number.isFinite(a) && Math.abs(a-b) < 1e-8, a + ' ≠ ' + b);
}

const sample = expectOk(base);
assert.deepEqual(sample.frames,[
  {id:'A',x:6,y:6,w:110,h:84},
  {id:'B',x:122,y:6,w:52,h:39},
  {id:'C',x:122,y:51,w:52,h:39}
]);
for (const pattern of ['AAB\nAAC', 'AAB\r\nAAC\r\n', '\nAAB/AAC\n'])
  assert.deepEqual(expectOk({...base,pattern}),sample);
const z = expectOk({...base,pattern:'.ZX/.ZQ'});
assert.deepEqual(z.frames.map(f=>f.id),['Z','X','Q']);
assert.equal(z.frames[0].x,64);
assert.equal(z.frames[0].h,84);
assert.deepEqual(expectOk({...base,pattern:'A',margin:0,gap:1e200}).frames,
  [{id:'A',x:0,y:0,w:180,h:96}]);
assert.deepEqual(expectOk({...base,pattern:'AAA/AAA'}).frames,
  [{id:'A',x:6,y:6,w:168,h:84}]);

for (const o of [null,undefined,true,0,[],{},'A']) expectError(o);
for (const k of ['width','height','margin','gap']) {
  for (const v of [undefined,null,'1',true,-1,NaN,Infinity,-Infinity])
    expectError({...base,[k]:v});
}
for (const pattern of [1,[],null,'','/','..','.. /..','ACD/AB','A//B','/A','A/',
    'A B','A-B','a','0','#','Ａ','A.A','AAB/ACC','AAA/A.A/AAA','AB/BA',
    'ABXABCDEF','A/B/C/D/E/F/G/H/I'])
  expectError({...base,pattern});
for (const bad of [
  {width:0},{height:0},{width:24},{height:18},{margin:Number.MAX_VALUE},
  {gap:Number.MAX_VALUE},{width:24.1},{height:18.1},{gap:Number.MIN_VALUE},
  {pattern:'A',width:0.8,margin:0.4},{pattern:'A',height:0.099,margin:0}
]) expectError({...base,...bad});
expectOk({...base,width:24.3,height:18.2});
expectOk({...base,pattern:'A',width:0.1,height:0.1,margin:0});

// Read the cell centres back from the output instead of duplicating the
// area-scanning logic. This tests spanning, gutters and empty cells together.
function checkCells(o) {
  const p = expectOk(o);
  const lines = o.pattern.split('/');
  assert.equal(p.rows,lines.length);
  assert.equal(p.cols,lines[0].length);
  const expectedIds = [...new Set(lines.join('').replace(/\./g,''))];
  assert.deepEqual(p.frames.map(f=>f.id),expectedIds);
  const dx = (o.width-2*o.margin+o.gap)/p.cols;
  const dy = (o.height-2*o.margin+o.gap)/p.rows;
  for (let y=0; y<p.rows; y++) {
    for (let x=0; x<p.cols; x++) {
      const cx = o.margin + dx*(x+0.5) - o.gap/2;
      const cy = o.margin + dy*(y+0.5) - o.gap/2;
      const found = p.frames.filter(f => f.x < cx && cx < f.x+f.w && f.y < cy && cy < f.y+f.h);
      assert.deepEqual(found.map(f=>f.id), lines[y][x] === '.' ? [] : [lines[y][x]]);
    }
  }
  for (const f of p.frames) {
    assert.ok(f.x >= o.margin && f.y >= o.margin);
    assert.ok(f.x+f.w+o.margin <= o.width+1e-8 && f.y+f.h+o.margin <= o.height+1e-8);
    for (const g of p.frames) {
      if (f !== g) assert.ok(Math.max(g.x-f.x-f.w,f.x-g.x-g.w,g.y-f.y-f.h,f.y-g.y-g.h)
        >= o.gap-1e-8, o.pattern);
    }
  }
  const t = lines[0].split('').map((_,x) => lines.map(s=>s[x]).join('')).join('/');
  const transposed = expectOk({...o,width:o.height,height:o.width,pattern:t});
  for (const f of p.frames) {
    const g = transposed.frames.find(g=>g.id===f.id);
    close(f.x,g.y);
    close(f.y,g.x);
    close(f.w,g.h);
    close(f.h,g.w);
  }
}
assert.equal(Mosaic.templates[0].pattern,'AAB/AAC');
assert.equal(new Set(Mosaic.templates.map(t=>t.pattern)).size,Mosaic.templates.length);
for (const {name,pattern} of Mosaic.templates) {
  assert.ok(/[\u4e00-\u9fff]/.test(name));
  for (const gap of [0,0.1,4.5]) checkCells({...base,width:175.9,margin:7.3,gap,pattern});
}
assert.equal(Mosaic.grid(2,3,5),'ABC/DE.');
for (const args of [[1,1,0],[1,1,2],[8,8,27],[1,2],[1,'2',2],[1,2,1.5],
    [0,1,1],[1,9,1],[1,1,NaN],[1.2,1,1],[9,1,1]])
  assert.equal(Mosaic.grid(...args),'');
let grids = 0;
for (let r=1; r<=8; r++) {
  for (let c=1; c<=8; c++) {
    for (let n=1; n<=Math.min(26,r*c); n++) {
      const pattern = Mosaic.grid(r,c,n);
      assert.equal(pattern.split('/').length,r);
      assert.equal(pattern.replace(/[./]/g,''),'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0,n));
      checkCells({...base,pattern});
      grids++;
    }
  }
}

// Exhaust all possible occupancy masks in a 3x3 matrix. The number of
// non-empty rectangles is C(4,2) squared, or 36.
let accepted = 0;
for (let mask=0; mask<512; mask++) {
  const pattern = Array.from({length:9},(_,i)=>mask & (1<<i)?'A':'.').join('').match(/.../g).join('/');
  const o = {...base,pattern};
  if (Mosaic.plan(o).ok) { checkCells(o); accepted++; }
  else expectError(o);
}
assert.equal(accepted,36);

// Verify the browser entry point in an environment with no CommonJS.
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('./mosaic.js'),'utf8'),ctx);
const browser = vm.runInContext('Mosaic',ctx);
assert.equal(JSON.stringify(browser.plan(base)),JSON.stringify(sample));
console.log('Mosaic passed:', Mosaic.templates.length, 'templates,', grids, 'grids, 512 occupancy masks.');
