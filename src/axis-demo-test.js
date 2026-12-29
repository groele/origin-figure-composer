'use strict';
const assert = require('node:assert/strict');
const {charts,create} = require('./axis-demo.js');

assert.equal(typeof create,'function');
assert.equal(charts.length,4);
for (const key of ['caption','name','w','h','x','y','font'])
  assert.equal(new Set(charts.map(c => c[key])).size,4,key);

const fractions = [];
for (const chart of charts) {
  const {x,y,w,h,right,bottom,font,signed,signal} = chart;
  assert.ok([x,y,w,h,right,bottom,font].every(Number.isSafeInteger));
  assert.equal(w*3,h*5);
  assert.ok(w>=560 && w<=1000);
  // Room for the rotated axis label and the outermost tick characters.
  assert.ok(x>=4*font && y>=font/2 && right>=font/2 && bottom>=3*font);
  assert.ok(h>=7*font);
  fractions.push(w/(x+w+right));
  for (let i=0; i<=w; i++) {
    const t = 8*i/w;
    const value = signal(t);
    assert.ok(Number.isFinite(value) && value<1.2 && value>(signed ? -1.2 : 0));
    assert.equal(value,signal(t));
  }
}

// Matching outer image widths must produce a visible disagreement before
// calibration. All four frames can then match in both dimensions without warp.
assert.ok(Math.max(...fractions)/Math.min(...fractions)>1.1);
const [sine,decay,gaussian,damped] = charts.map(c => c.signal);
assert.equal(sine(1),1);
assert.equal(sine(3),-1);
assert.equal(decay(0),1);
assert.ok(decay(0)>decay(4) && decay(4)>decay(8));
assert.equal(gaussian(4),1);
assert.equal(gaussian(3),gaussian(5));
assert.ok(damped(0)>damped(2) && damped(2)>damped(4) && damped(1)<0);
console.log('Passed four analytic demo signals, 5:3 frames, intentional margin and font variation.');
