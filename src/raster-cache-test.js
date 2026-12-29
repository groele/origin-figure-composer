'use strict';
const assert=require('node:assert/strict');
const Cache=require('./raster-cache.js');
const frame=id=>({slot:{photo:{id,w:512,h:512}},source:{x:0,y:0,w:512,h:512}});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
  const a=frame('A'),b=frame('B'),c=frame('C');
  let active=0,peak=0;
  const calls=[];
  async function encode(f){
    const id=f.slot.photo.id;
    calls.push(id);peak=Math.max(peak,++active);
    await wait(id==='A'?12:1);active--;return id;
  }
  const cache=Cache.create(2);
  assert.deepEqual(await cache.prepare([a,b],encode),['A','B']);
  assert.equal(peak,2);
  assert.deepEqual(await cache.prepare([b,a],encode),['B','A']);
  assert.equal(calls.length,2);
  await cache.prepare([c,a],encode);
  assert.equal(calls.length,3);
  await cache.prepare([a,b],encode);
  assert.equal(calls.length,4);
  const shifted={...a,source:{...a.source,x:0.001}};
  await cache.prepare([shifted],encode);
  assert.equal(calls.length,5);
  cache.remove(a.slot.photo);
  await cache.prepare([shifted],encode);
  assert.equal(calls.length,6);
  await cache.prepare([frame('A')],encode); // same name, different source
  assert.equal(calls.length,7);
  const d=frame('D'); d.slot.photo.w=16384;
  peak=0;
  await Cache.create().prepare([a,d],encode);
  assert.equal(peak,1);
  let completed=false;
  await assert.rejects(Cache.create().prepare([a,b,c],async f=>{
    if(f===b)throw Error('failed');
    assert.equal(f,a);await wait(5);completed=true;return 'A';
  }),/failed/);
  assert.equal(completed,true);
  await assert.rejects(cache.prepare([d],async()=>({length:121*1024**2})),/过大/);
  assert.deepEqual(await cache.prepare([d],encode),['D']);
  assert.throws(()=>Cache.create(0),RangeError);
  console.log('Raster cache passed: bounded concurrency, ordered output, crop and identity keys, LRU, failed workers.');
})().catch(error=>{console.error(error);process.exitCode=1});
