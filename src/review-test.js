'use strict';
const assert=require('node:assert/strict');
const {create,describe,check}=require('./review.js');
const kit=require('./figure-kit.js');
const scene=require('./figure-scene.js');
const proof=require('./proof.js');

const id='0123456789abcdef'.repeat(2);
const photo={w:1500,h:900,name:'PRIVATE.png'};
const options={panels:[photo,photo],pattern:'AB'};
const good=kit.inspect(options).report;
const choices=kit.recommend(options).slice(0,3);
const packet=create(good,choices,id);
assert.deepEqual(packet.issues,[]); // no calibration requested
assert.equal(packet.format,'OFC-review-1');
assert.equal(packet.dpi,300);
assert.equal(packet.requestId,id);
assert.deepEqual(packet.candidates.map(c=>c.id),['L1','L2','L3']);
assert.equal(packet.candidates[0].coverage,Number((choices[0].coverage*100).toFixed(3)));
assert.deepEqual(packet.panels[0],{id:'A',dpi:Number(good.panels[0].dpi.toFixed(3)),visible:100,
  axisWidth:null,axisHeight:null,textHeight:null});

// Use a real scene for the empty and cropped panels, including a private spare.
const base={width:180,height:120,margin:7,gap:4,pt:10,dpi:300,labels:'none',theme:'light',
  axisMode:'off',pattern:'AB',slots:[
    {photo:null,fit:'contain',caption:''},
    {photo:{w:200,h:70},fit:'cover',x:50,y:50,caption:'PRIVATE'},
    {photo,fit:'contain',caption:'PRIVATE spare'}
  ]};
const report=proof.inspect(base,scene.compose(base,()=>500));
const blockers=create(report,[],id);
assert.deepEqual(blockers.issues,[
  {code:'MISSING',panels:['A']},{code:'LAYOUT',panels:[]},
  {code:'LOW_DPI',panels:['B']},{code:'CROP',panels:['B']}
]);
assert.deepEqual(blockers.panels[0],{id:'A',dpi:null,visible:0,axisWidth:null,axisHeight:null,textHeight:null});
assert.ok(blockers.panels[1].visible<100);
assert.equal(blockers.panels.length,2);
assert.deepEqual(blockers.candidates,[]);
assert.doesNotMatch(JSON.stringify(blockers),/PRIVATE/);

const measured=[10,10.1,10.01,null].map((value,i)=>({
  ...good.panels[0],id:'ABCD'[i],
  axisMm:value==null?undefined:{w:value,h:value},
  textMm:i<2?value:null
}));
const source={...good,panels:measured};
const before=create(source,choices,id);
assert.deepEqual(before.issues,[
  {code:'AXIS_MISSING',panels:['D']},{code:'TEXT_MISSING',panels:['C']}
]); // Exact 0.10 mm is allowed despite floating point cancellation.
measured[1].axisMm={w:10.1004,h:11};
measured[1].textMm=10.12;
assert.equal(before.panels[1].textHeight,10.1);
const expected=create(source,choices,id);
assert.deepEqual(expected.issues,[
  {code:'AXIS_MISSING',panels:['D']},{code:'AXIS_WIDTH',panels:['A','B','C']},
  {code:'AXIS_HEIGHT',panels:['A','B','C']},{code:'TEXT_MISSING',panels:['C']},
  {code:'TEXT_HEIGHT',panels:['A','B']}
]);
for(const issue of [...expected.issues,...blockers.issues]){
  assert.ok(describe(issue).length>8);
  for(const p of issue.panels)assert.ok(describe(issue).includes(p));
}
assert.throws(()=>describe({code:'constructor',panels:[]}));
assert.throws(()=>describe({code:'CROP',panels:['<script>']}));

// Nested fields and serialization hooks must not cross the review boundary.
const secret={caption:'PRIVATE',toJSON(){throw new Error('read private content')}};
source.name='PRIVATE';
source.panels[0].photo=secret;
source.panels[1].axisMm.extra=secret;
choices[0].pattern='PRIVATE';
choices[1].report.summary.futureField=secret;
assert.deepEqual(JSON.parse(JSON.stringify(create(source,choices,id))),expected);
assert.doesNotMatch(JSON.stringify(expected),/PRIVATE|pattern|caption|photo|src|url/);
assert.throws(()=>create(source,choices,id.toUpperCase()));
assert.throws(()=>create(source,choices.concat(choices),id));
for(const field of [{id:'PRIVATE'}, {dpi:NaN}, {visiblePercent:101}, {textMm:secret},
                     {axisMm:{w:1,h:Infinity}}, {id:'B'}]){
  assert.throws(()=>create({...source,panels:[{...measured[0],...field},measured[1]]},[],id));
}

const response={format:'OFC-advice-1',requestId:id,provider:'rules',choice:'L1',
  priorities:expected.issues.map(i=>i.code).reverse()};
for(const provider of ['rules','local','openai']){
  const input={...response,provider};
  const result=check(expected,input);
  assert.deepEqual(result,input);
  assert.notEqual(result,input);
  assert.notEqual(result.priorities,input.priorities);
}
assert.equal(check(packet,{...response,choice:null,priorities:[]}).choice,null);
for(const changes of [
  {requestId:'f'.repeat(32)}, {provider:'unknown'}, {format:'OFC-advice-2'}, {choice:'L4'},
  {choice:1}, {choice:'L1\n'}, {choice:{id:'L1'}}, {instruction:'open a file'}, {extra:null},
  {priorities:[]}, {priorities:null}, {priorities:[...response.priorities,'CROP']},
  {priorities:response.priorities.map(()=>response.priorities[0])},
  {priorities:['MISSING',...response.priorities.slice(1)]},
  {priorities:Array(response.priorities.length)}
])assert.throws(()=>check(expected,{...response,...changes}),TypeError);
for(const input of [null, [], false, {}, JSON.parse('{"__proto__":{}}')])
  assert.throws(()=>check(expected,input),TypeError);
assert.throws(()=>check(blockers,{...response,priorities:blockers.issues.map(i=>i.code)}));
console.log('Review passed: 9 local findings, private data exclusion and strict request-bound advice.');
