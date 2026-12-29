'use strict';
const assert=require('node:assert/strict');
const kit=require('./figure-kit.js');
assert.equal(kit.apiVersion,1);
const pair={panels:[{w:400,h:800},{w:400,h:800}],width:170,height:160,gap:2,margin:2};
assert.throws(()=>kit.recommend({...pair,axisMode:'width'}));
assert.equal(kit.recommend(pair)[0].pattern,'AB');
assert.equal(kit.recommend({...pair,panels:pair.panels.map(()=>({w:800,h:400}))})[0].pattern,'A/B');
assert.throws(()=>kit.inspect({...pair,pattern:'A'}));
assert.throws(()=>kit.recommend({...pair,labels:'lower'}));
assert.throws(()=>kit.recommend({...pair,panels:[{w:0,h:100}]}));
assert.throws(()=>kit.recommend({...pair,panels:[{w:30,h:20,axis:{x:0,y:4,w:100,h:10}}]}));
assert.throws(()=>kit.recommend({...pair,priority:'invalid'}));
let layouts=0;
for(let n=1;n<=26;n++){
  const panels=Array.from({length:n},(_,i)=>({w:300+77*(i%7),h:103*(1+i%6),
    caption:'SECRET',name:'PRIVATE',axis:{x:12,y:10,w:212,h:70,textPx:8+i%6}}));
  const source={panels,width:215,height:160,axisMode:'width',pt:9,labels:'upper'};
  const original=JSON.stringify(source);
  const width=(text,bold)=>bold?2:5;
  const choices=kit.recommend(source,width);
  assert.ok(choices.length);
  assert.equal(JSON.stringify(source),original);
  assert.doesNotMatch(JSON.stringify(choices),/SECRET|PRIVATE/);
  for(const {coverage,report} of choices){
    assert.ok(coverage>0&&coverage<=1+1e-8);
    assert.equal(report.panels.length,n);
    assert.equal(report.summary.cropped,0);
    assert.ok(report.alignment.deltaWidthMm<1e-8);
    layouts++;
  }
  const best=choices[0];
  assert.deepEqual(kit.inspect({...source,pattern:best.pattern},width),best);
  const clear=kit.recommend({...source,priority:'resolution'},width);
  assert.equal(clear[0].report.summary.lowDpi,Math.min(...choices.map(c=>c.report.summary.lowDpi)));
  const area=kit.recommend({...source,priority:'area'},width);
  assert.equal(area[0].coverage,Math.max(...choices.map(c=>c.coverage)));
}
console.log('FigureKit v1 passed',layouts,'layouts across 1–26 images with calibrated panels and 3 priorities.');
