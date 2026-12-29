'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Mosaic = require('./mosaic.js');
const FigureScene = require('./figure-scene.js');
const FigureProof = require('./proof.js');

const photo = Object.freeze({w:400, h:200});
const slot = Object.freeze({photo, fit:'contain', x:50, y:50, caption:''});
const base = Object.freeze({width:100, height:100, margin:0, gap:0, pattern:'A',
  labels:'none', theme:'light', dpi:300, pt:10, slots:Object.freeze([slot])});
const measure = (text, bold) => text.length * (bold ? 2 : 1);
const scene = (options = {}) => FigureScene.compose({...base, ...options}, measure);
const first = overrides => scene({slots:[{...slot, ...overrides}]}).frames[0];
function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' != ' + expected);
}

assert.deepEqual(first({}).box, {x:0, y:25, w:100, h:50});
assert.deepEqual(first({photo:{w:200, h:400}}).box, {x:25, y:0, w:50, h:100});
for (const focus of [0, 17, 50, 100]) {
  const wide = first({fit:'cover', x:focus, y:100-focus});
  const tall = first({fit:'cover', x:100-focus, y:focus, photo:{w:200, h:400}});
  assert.deepEqual(wide.box, {x:0, y:0, w:100, h:100});
  assert.deepEqual(wide.box, tall.box);
  assert.deepEqual(wide.source, {x:focus * 2, y:0, w:200, h:200});
  assert.deepEqual(tall.source, {x:0, y:focus * 2, w:200, h:200});
}

const empty = first({photo:null});
assert.equal(empty.box, null);
assert.equal(empty.source, null);
const sample = {...base, pattern:'ZX', slots:[slot, {...slot, photo:null}, {...slot, caption:'unused'}]};
const pending = scene(sample);
assert.equal(pending.missing, 1);
assert.equal(pending.frames[0].area.h, 100); // Spare captions never reserve a line.
assert.equal(pending.frames[0].slot, slot);
assert.equal(pending.frames[0].id, 'Z');
assert.equal(FigureProof.inspect(sample, pending).summary.missing, 1);
for (const [labels, expected] of Object.entries({
  lower:['(a)', '(b)'], upper:['A', 'B'], number:['1', '2'], none:['', '']
})) {
  const s = scene({...sample, labels});
  assert.deepEqual(s.frames.map(f => f.tag), expected);
  close(s.frames[0].area.y, labels === 'none' ? 0 : s.line);
  close(s.frames[0].offset, labels === 'none' ? 0 : expected[0].length * 2 + base.pt * 25.4/72 * .8);
}
const titled = scene({pattern:'AB', slots:[slot, {...slot, caption:'B'}]});
close(titled.line, base.pt * 25.4/72 * 1.55);
for (const f of titled.frames) close(f.area.h, 100 - titled.line);
assert.equal(scene({width:30, slots:[{...slot, caption:'x'.repeat(29)}]}).issues.length, 1);
assert.equal(scene({width:30, slots:[{...slot, caption:'x'.repeat(28)}]}).issues.length, 0);
assert.equal(scene({height:26, labels:'upper', pt:60}).issues.length, 1);
assert.deepEqual(scene({pattern:'AA/AB'}).issues, Mosaic.plan({...base, pattern:'AA/AB'}).errors);
assert.equal(scene().bg, '#ffffff');
assert.equal(scene({theme:'dark'}).fg, '#ffffff');
assert.equal(scene({theme:'dark'}).bg, '#162e3a');
assert.equal(scene({theme:'clear'}).bg, 'transparent');

const tiny = scene({width:26, height:26, pattern:'AB', axisMode:'width', slots:[
  {...slot,photo:{w:16384,h:1024},axis:{x:0,y:0,w:2,h:512}},
  {...slot,photo:{w:2000,h:500},axis:{x:0,y:0,w:1980,h:480}}
]});
assert.equal(tiny.frames[1].box.h.toFixed(3),'0.000');
assert.match(tiny.issues.join(' '), /面板 B 图片过小/);
assert.equal(FigureProof.inspect(base,tiny).summary.layoutIssues,1);

let checked = 0;
for (const {pattern} of Mosaic.templates) {
  for (const fit of ['contain', 'cover']) {
    for (const [width, height] of [[338.67,190.5], [85,115], [180,120]]) {
      const slots = Array.from({length:26}, (_, i) => ({...slot, fit, x:i*3, y:100-i*3,
        photo:i%2 ? {w:773,h:1571} : {w:1483,h:761}}));
      const state = {...base, width, height, pattern, slots, gap:1.2, margin:3.4, labels:'lower'};
      const s = scene(state);
      assert.deepEqual(s.issues, []);
      const proof = FigureProof.inspect(state, s);
      assert.equal(proof.summary.placed, Mosaic.plan(state).frames.length);
      if (fit === 'contain') assert.equal(proof.summary.cropped, 0);
      for (const [i, {area, box, source}] of s.frames.entries()) {
        const {photo:p, x, y} = slots[i];
        close(box.w / box.h, source.w / source.h);
        close(box.x + box.w / 2, area.x + area.w / 2);
        close(box.y + box.h / 2, area.y + area.h / 2);
        assert.ok(box.w <= area.w && box.h <= area.h);
        assert.ok(source.w <= p.w && source.h <= p.h);
        close(proof.panels[i].dpi, source.w / box.w * 25.4);
        if (fit === 'contain') {
          assert.deepEqual(source, {x:0, y:0, w:p.w, h:p.h});
          close(Math.max(box.w / area.w, box.h / area.h), 1);
        } else {
          close(box.w, area.w);
          close(box.h, area.h);
          close(Math.max(source.w / p.w, source.h / p.h), 1);
          close(source.x, (p.w - source.w) * x / 100);
          close(source.y, (p.h - source.h) * y / 100);
        }
        checked++;
      }
    }
  }
}

// The offline bundle also runs without CommonJS or a DOM.
const browser = vm.createContext({base, measure});
for (const file of ['./mosaic.js', './axis-align.js', './figure-scene.js'])
  vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), browser);
assert.equal(vm.runInContext('FigureScene.compose(base, measure).frames[0].box.h', browser), 50);
console.log('Figure scene passed: ' + checked + ' image placements, focus, labels and print checks.');
