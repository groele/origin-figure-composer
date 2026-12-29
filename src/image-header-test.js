'use strict';
// These fixtures isolate frame headers. Decoding full pixel streams belongs to
// browser tests, without allocating a canvas for every limit case.
const assert = require('node:assert/strict');
const {check} = require('./image-header.js');
const bad = (bytes, pattern = /[\u4e00-\u9fff]/) => assert.throws(() => check(bytes), pattern);
const over = /3200 万像素/;
const animation = /动画/;
function good(bytes, width, height, type) {
  assert.deepEqual(check(bytes), {width, height, type:'image/'+type});
  const padded = Buffer.concat([Buffer.alloc(13),bytes,Buffer.alloc(5)]);
  assert.deepEqual(check(new Uint8Array(padded.buffer,padded.byteOffset+13,bytes.length)),
                   {width,height,type:'image/'+type});
}
const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg==','base64');
const lossy = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAQAcJaQAA3AA/vuUAAA=','base64');
good(tiny,1,1,'png');
good(lossy,1,1,'webp');

function png(width,height,extra='') {
  const ihdr = Buffer.from(tiny.subarray(0,33));
  ihdr.writeUInt32BE(width,16);
  ihdr.writeUInt32BE(height,20);
  const chunk = Buffer.alloc(extra ? 12 : 0);
  if (extra) chunk.write(extra,4);
  return Buffer.concat([ihdr,chunk,tiny.subarray(33)]);
}
good(png(8000,4000),8000,4000,'png');
good(png(16384,1),16384,1,'png');
bad(png(1,16385),over);
bad(png(8000,4001),over);
bad(png(0,1));
bad(png(1,1,'IHDR'));
for (const tag of ['acTL','fcTL','fdAT']) bad(png(1,1,tag),animation);
const broken = Buffer.from(tiny);
broken.writeUInt32BE(0xffffffff,33);
bad(broken);

function jpeg(width,height,progressive=false) {
  // APP1 carries EXIF orientation 6 (clockwise 90 degrees).
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000','hex');
  const frame = Buffer.from('ffc0000b080000000001011100','hex');
  if (progressive) frame[1] = 0xc2;
  frame.writeUInt16BE(width,7);
  frame.writeUInt16BE(height,5);
  return Buffer.concat([Buffer.from([255,216]), exif, frame,
                        Buffer.from('ffda0008010100003f0000ffd9','hex')]);
}
good(jpeg(450,860),450,860,'jpeg');
good(jpeg(16384,1,true),16384,1,'jpeg');
bad(jpeg(0,10));
bad(jpeg(1,16385),over);
bad(jpeg(4000,8001),over);
const corrupt = jpeg(640,480);
corrupt.writeUInt16BE(1,4);
bad(corrupt);

function chunk(tag,payload) {
  const b = Buffer.alloc(8+payload.length+(payload.length%2));
  b.write(tag);
  b.writeUInt32LE(payload.length,4);
  payload.copy(b,8);
  return b;
}
function riff(...parts) {
  const b = Buffer.concat([Buffer.from('RIFF____WEBP'),...parts]);
  b.writeUInt32LE(b.length-8,4);
  return b;
}
function vp8x(w,h,flags=0) {
  const b = Buffer.alloc(10);
  b[0] = flags;
  b.writeUIntLE(w-1,4,3);
  b.writeUIntLE(h-1,7,3);
  return chunk('VP8X',b);
}
function vp8l(w,h) {
  const b = Buffer.alloc(5);
  b[0] = 0x2f;
  b.writeUInt32LE((w-1)+((h-1)<<14),1);
  return chunk('VP8L',b);
}
good(riff(vp8l(1,16384)),1,16384,'webp');
good(riff(vp8x(20,40,8),chunk('EXIF',Buffer.alloc(9)),vp8l(20,40)),20,40,'webp');
bad(riff(vp8x(2,3),vp8l(3,2)));
bad(riff(vp8x(16385,1),vp8l(1,1)),over);
bad(riff(vp8x(1,1),vp8l(8001,4000)),over);
bad(riff(vp8x(2,3,2),vp8l(2,3)),animation);
for (const tag of ['ANMF','ANIM']) bad(riff(vp8l(1,1),chunk(tag,Buffer.alloc(8))),animation);
bad(riff(vp8l(2,3),vp8l(2,3)));
bad(riff(chunk('VP8 ',Buffer.alloc(10))));
const large = Buffer.from(lossy);
large.writeUInt16LE(8001,26);
large.writeUInt16LE(4000,28);
bad(large,over);

for (const v of [null,[],{},'png',new ArrayBuffer(64),new Uint8Array(16)]) bad(v);
for (const sample of [tiny,lossy.subarray(0,42),riff(vp8l(3,5)),jpeg(50,10).subarray(0,-3)]) {
  for (let k=0;k<sample.length;++k) bad(sample.subarray(0,k));
}
console.log('Passed image header limits, EXIF and progressive JPEG, PNG, WebP variants, animation and truncation checks.');
