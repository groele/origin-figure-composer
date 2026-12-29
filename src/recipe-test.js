'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Mosaic = require('./mosaic.js');
const Recipe = require('./recipe.js');

function project(pattern = 'AAB/AAC', count = 4) {
  return {
    width:338.67,height:190.5,margin:4.2,gap:1.5,pattern,
    labels:'number',pt:17,theme:'dark',dpi:600,author:'private-author',
    slots:Array.from({length:count}, (_,i) => ({
      fit:i % 2 ? 'contain' : 'cover',x:i*3,y:100-i,caption:'private-caption-'+i,
      photo:{file:{name:'private-'+i+'.png'},url:'blob:private-'+i},notes:'private-note'
    }))
  };
}

const local = project('AB/CD',5);
Object.assign(local,{width:180,height:120,dpi:96,gap:2,margin:5,theme:'light',labels:'upper',pt:12});
for (const slot of local.slots) Object.assign(slot,{fit:'contain',x:50,y:50});
local.slots[1].photo = null;
const localSnapshot = structuredClone(local);
const source = project();
const stored = Recipe.create(source);
assert.deepEqual(stored,{
  format:'OFC-recipe-1',
  plan:{width:338.67,height:190.5,margin:4.2,gap:1.5,pattern:'AAB/AAC',
    labels:'number',pt:17,theme:'dark',dpi:600,slots:[
      {fit:'cover',x:0,y:100},{fit:'contain',x:3,y:99},{fit:'cover',x:6,y:98}
    ]}
});
const json = JSON.stringify(stored);
assert.doesNotMatch(json,/private|photo|caption|file|blob:|notes|author/);
// A metadata-only export must not inspect even the first spare or local media.
const hidden = project();
for (const key of ['photo','caption']) Object.defineProperty(hidden.slots[0],key,{
  get() { throw new Error('read '+key); }
});
Object.defineProperty(hidden.slots,3,{get() { throw new Error('read spare'); }});
assert.deepEqual(Recipe.create(hidden),stored);

const next = Recipe.apply(JSON.parse(json),local);
assert.deepEqual(Recipe.create(next),stored);
assert.equal(next.slots.length,5);
for (const [i,slot] of next.slots.entries()) {
  assert.notEqual(slot,local.slots[i]);
  assert.equal(slot.photo,local.slots[i].photo);
  assert.equal(slot.caption,local.slots[i].caption);
  if (i >= 3) assert.deepEqual(slot,local.slots[i]);
}
next.slots[0].caption = 'new caption';
next.slots[3].fit = 'cover';
assert.deepEqual(local,localSnapshot);
assert.equal(JSON.stringify(stored),json);
assert.deepEqual(source,project());

// Grow from one empty panel to all built-in arrangements or a 26-panel grid.
const tiny = project('A',1);
tiny.slots[0].photo = null;
for (const pattern of [...Mosaic.templates.map(t => t.pattern),'.ZX/.ZQ',Mosaic.grid(5,6,26)]) {
  const template = Recipe.create(project(pattern,26));
  const result = Recipe.apply(template,tiny);
  assert.equal(result.slots.length,template.plan.slots.length);
  assert.equal(result.slots[0].caption,tiny.slots[0].caption);
  assert.ok(result.slots.slice(1).every(s => s.photo === null && s.caption === ''));
  assert.deepEqual(Recipe.create(result),template);
}

for (const malformed of [null,{},[],1,'bad',{...stored,format:'OFC-collage-1'},
  {...stored,extra:null},{...stored,plan:null},Object.create(stored),
  JSON.parse(json.replace('{"format"', '{"__proto__":{},"format"'))])
  assert.throws(() => Recipe.apply(malformed,local),/模板/);

for (const [key,value] of [
  ['width',25.99],['width',Infinity],['height',1000.1],['height','120'],
  ['gap',NaN],['gap',-1],['margin',201],['margin',96],
  ['pattern',null],['pattern','A'.repeat(101)],['pattern','AA/AB'],
  ['labels','a'],['pt',9.5],['pt',4],['pt',61],['dpi','300'],['dpi',72],['theme','auto']
]) {
  assert.throws(() => Recipe.create({...project(),[key]:value}));
  assert.throws(() => Recipe.apply({...stored,plan:{...stored.plan,[key]:value}},local));
}
for (const invalid of [
  p => { delete p.labels; },p => { p.photo = {}; },p => { p.slots = null; },
  p => { p.slots.pop(); },p => { p.slots.push(p.slots[0]); },p => { delete p.slots[1]; },
  p => { p.slots[2] = null; },p => { p.slots[1].fit = 'stretch'; },
  p => { p.slots[1].x = 0.5; },p => { p.slots[0].x = -1; },p => { p.slots[2].y = 101; },
  p => { p.slots[0].caption = 'secret'; },p => { p.slots[2].photo = {}; }
]) {
  const bad = JSON.parse(json);
  invalid(bad.plan);
  assert.throws(() => Recipe.apply(bad,local),/模板/);
}
assert.deepEqual(local,localSnapshot);
assert.throws(() => Recipe.create(project('AB',1)),/模板/);
assert.throws(() => Recipe.create(project('A',27)),/模板/);

// Exercise the same scripts concatenated without a CommonJS loader.
const script = ['mosaic','recipe'].map(n => fs.readFileSync(require.resolve('./'+n+'.js'),'utf8')).join('\n');
const browser = vm.runInNewContext(script+'\nFigureRecipe;');
assert.equal(JSON.stringify(browser.create(browser.apply(stored,local))),json);
console.log('Passed recipe privacy, all built-in templates, local slot retention, schema and browser parity.');
