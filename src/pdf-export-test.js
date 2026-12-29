'use strict';
const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const pdf=require('./pdf-export.js');

async function check(){
  const width=4096,height=225,raw=Buffer.alloc(width*height*4);
  let reads=0;
  for(let i=0;i<raw.length;i++)raw[i]=(i*57+i%7)%256;
  const ctx={getImageData(x,y,w,h){
    assert.equal(x,0);assert.equal(w,width);assert.ok(w*h*3<=512*1024);
    reads++;return {data:raw.subarray(y*w*4,(y+h)*w*4)};
  }};
  const blob=await pdf.render(ctx,width,height,180,120);
  const file=Buffer.from(await blob.arrayBuffer()),s=file.toString('latin1');
  const start=Number(/startxref\n(\d+)\n%%EOF/.exec(s)[1]);
  assert.equal(blob.type,'application/pdf');
  assert.equal(s.slice(start,start+4),'xref');
  assert.ok(reads>1);
  for(const [index,line] of s.slice(start).split('\n').slice(3,8).entries()){
    const address=Number(line.slice(0,10));
    assert.equal(s.slice(address,address+7),(index+1)+' 0 obj');
  }
  const length=Number(/FlateDecode \/Length (\d+)/.exec(s)[1]);
  const begin=s.indexOf('stream\n')+7;
  assert.deepEqual(zlib.inflateSync(file.subarray(begin,begin+length)),raw.filter((v,i)=>i%4!==3));
  console.log('Lossless PDF passed banded compression, cross-references and exact RGB recovery.');
}
check().catch(e=>{console.error(e);process.exitCode=1});
