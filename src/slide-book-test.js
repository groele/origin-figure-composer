'use strict';
const assert = require('node:assert/strict');
const {snapshot, parse, usage, checkPng} = require('./slide-book.js');
const {compose} = require('./figure-scene.js');
const {templates} = require('./mosaic.js');
const swatch = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABMCAIAAAAdlCUiAAAAiUlEQVR4nO3QMQ0AMAzAsOEqfwRDNAZ7m8NSAEQ+d0afzvpBPECAAAECFA4QIECAAIUDBAgQIEDhAAECBAhQOECAAAECFA4QIECAAIUDBAgQIEDhAAECBAhQOECAAAECFA4QIECAAIUDBAgQIEDhAAECBAhQOECAAAECFA4QIECAAIUDBAgQoM0e48dNHcLeYlsAAAAASUVORK5CYII=';
const wrap = (...pages) => ({format:'OFC-book-1', items:pages.map(page=>({page, name:'本地页名'}))});
const textWidth = text => text.length * 2;
const state = {
  width:180, height:120, margin:7, gap:4, pt:10, labels:'lower', theme:'light', pattern:'AB',
  slots:Array.from({length:26}, (_, i) => ({photo:{name:'private.png', file:'not included', w:75,h:25},
    x:50, y:50, caption:i===25?'hidden':'图', fit:i%2?'cover':'contain'}))
};
function pageFor(options) {
  const config = {...state,...options};
  const scene = compose(config,textWidth);
  return snapshot(config, scene, scene.frames.map(()=>swatch));
}
const p = pageFor({});
const large = Buffer.from(swatch.split(',')[1], 'base64');
large.writeUInt32BE(4000,16);
large.writeUInt32BE(4000,20);
const largeImage = {src:'data:image/png;base64,' + large.toString('base64')};
assert.throws(()=>usage(wrap({frames:Array(7).fill(largeImage)}).items), /9600/);
assert.throws(()=>usage(wrap(...Array(5).fill({frames:Array(5).fill(largeImage)})).items), /3.84/);
assert.ok(Object.isFrozen(p) && Object.isFrozen(p.frames) && Object.isFrozen(p.frames[0]) && Object.isFrozen(p.frames[0].box));
assert.throws(()=>p.frames[0].box.x = 0);
const saved = JSON.stringify(wrap(p,p));
for (const term of ['private.png','not included','hidden','axisMode','candidate','source']) assert.ok(!saved.includes(term));
assert.deepEqual(parse(saved),wrap(p,p).items);
assert.deepEqual(usage(parse(saved)), {panels:4, chars:4*swatch.length});
assert.equal(checkPng(swatch).info.type,'image/png');
assert.throws(()=>checkPng(swatch.slice(0,50)+'X'+swatch.slice(51)));
assert.throws(()=>checkPng(swatch.slice(0,44)));
assert.throws(()=>checkPng(swatch+'#extra'));
assert.throws(()=>checkPng(swatch.replace('image/png','image/jpeg')));
assert.throws(()=>snapshot(state,{missing:1,issues:[]},[]));
assert.throws(()=>parse('{'));
assert.throws(()=>parse(JSON.stringify(wrap())));
assert.throws(()=>parse(JSON.stringify(wrap(p,pageFor({width:179.9})))));
assert.throws(()=>usage(wrap(...Array(41).fill(p)).items));
assert.throws(()=>usage(wrap(...Array(40).fill(pageFor({pattern:'ABCDE'}))).items));
assert.throws(()=>usage([{page:{frames:[{src:{length:64*1024**2+1}}]}}]));
assert.equal(usage(wrap(...Array(40).fill(pageFor({pattern:'AB/CD'}))).items).panels,160);

for (const mutate of [
  d=>d.format='OFC-collage-2', d=>d.unknown=true,
  d=>d.items[1].name='a'.repeat(61), d=>d.items[1].name='bad\nline',
  (d,v)=>v.pt='10', (d,v)=>v.line=-1, (d,v)=>v.fg='#aaaaaa',
  (d,v)=>v.bg='#ffffff" bad', (d,v)=>v.frames=[],
  (d,v,f)=>f.id='A', (d,v,f)=>f.tag='odd', (d,v,f)=>f.caption='\u0001',
  (d,v,f)=>f.offset=-1, (d,v,f)=>f.y=-2, (d,v,f)=>f.box.w=10000,
  (d,v,f)=>f.box.x=0, (d,v,f)=>f.box.src='private',
  (d,v,f)=>f.src='https://example.invalid/a', (d,v,f)=>f.source={x:0},
  (d,v,f)=>v.frames[1]={...v.frames[0], id:'B'}
]) {
  const d=JSON.parse(saved), page=d.items[1].page;
  mutate(d,page,page.frames[1]);
  assert.throws(()=>parse(JSON.stringify(d)));
}

for (const {pattern} of templates) {
  for (const labels of ['none','lower','upper','number']) {
    for (const theme of ['light','dark','clear']) {
      const result = pageFor({pattern, labels, theme});
      assert.deepEqual(parse(JSON.stringify(wrap(result))),wrap(result).items);
    }
  }
}
console.log('Passed 240 slide snapshots, privacy, geometry, PNG validation and queue budgets.');
