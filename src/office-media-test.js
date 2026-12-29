'use strict';
// In-memory ZIP fixtures. No sample documents, subprocesses or dependencies.
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const {extract} = require('./office-media.js');
if (typeof File === 'undefined') globalThis.File = require('node:buffer').File;
// Older Node releases lack the browser's deflate-raw option. Only tests use
// this adapter and they still exercise the module's bounded stream reader.
try { new DecompressionStream('deflate-raw'); }
catch {
  globalThis.DecompressionStream = function(format) {
    assert.equal(format, 'deflate-raw');
    return require('node:stream').Duplex.toWeb(zlib.createInflateRaw());
  };
}

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg==', 'base64');
const jpeg = Buffer.from([255,216,255,224,0,2,255,217]);
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAQAcJaQAA3AA/vuUAAA=', 'base64');
const media = (n, prefix = 'ppt') => prefix + '/media/image' + n + '.png';
const pngEntry = n => ({path:media(n), body:png});
function crc(bytes) {
  if (zlib.crc32) return zlib.crc32(bytes);
  let n = -1;
  for (const byte of bytes) {
    n ^= byte;
    for (let j=0; j<8; j++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  return (n ^ -1) >>> 0;
}

function zip(entries, comment = '') {
  const local = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.path), data = e.body ?? Buffer.from('x');
    const packed = e.deflate ? zlib.deflateRawSync(data) : data;
    const flags = 0x800 | (e.descriptor ? 8 : 0) | (e.encrypted ? 1 : 0);
    const info = Buffer.alloc(12);
    info.writeUInt32LE(e.crc ?? crc(data), 0);
    info.writeUInt32LE(packed.length, 4);
    info.writeUInt32LE(e.declared ?? data.length, 8);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50);
    l.writeUInt16LE(20,4);
    l.writeUInt16LE(flags,6);
    l.writeUInt16LE(e.deflate ? 8 : 0,8);
    if (!e.descriptor) info.copy(l,14);
    l.writeUInt16LE(name.length,26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(20,4);
    l.copy(c,6,4,14);
    info.copy(c,16);
    c.writeUInt16LE(name.length,28);
    c.writeUInt32LE(offset,42);
    local.push(l,name,packed);
    central.push(c,name);
    offset += l.length + name.length + packed.length;
    if (e.descriptor) {
      if (e.descriptor === 'signed') {local.push(Buffer.from('504b0708','hex'));offset += 4;}
      local.push(info);
      offset += info.length;
    }
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(dir.length,12);
  end.writeUInt32LE(offset,16);
  end.writeUInt16LE(Buffer.byteLength(comment),20);
  return Buffer.concat([...local,dir,end,Buffer.from(comment)]);
}

async function main() {
  const read = (bytes, ext='pptx') => extract(new File([bytes], 'local.' + ext));
  const ordinary = zip([
    pngEntry(10), {path:'ppt/media/image7.WebP',body:webp,deflate:true,descriptor:'signed'},
    {path:'ppt/media/image3.jpeg',body:jpeg,descriptor:'unsigned'},
    {...pngEntry(2),deflate:true},
    {path:'ppt/media/特殊图名.png',body:png},{path:'ppt/media/image1.png',body:png},
    {path:'ppt/media/image8.emf'},{path:'ppt/media/image4.svg'},
    {path:'ppt/slides/_rels/slide1.xml.rels',body:Buffer.from('https://example.org/example.png')},
    {path:'docProps/thumbnail.jpeg'},{path:media(6,'word')},{path:'ppt/media/sub/test.png'}
  ], 'comment');
  const files = await read(ordinary, 'PPTX');
  assert.deepEqual(files.map(f=>f.name), ['image1.png','image2.png','image3.jpeg','image7.webp','image10.png','image3.png']);
  assert.deepEqual(files.map(f=>f.type), ['image/png','image/png','image/jpeg','image/webp','image/png','image/png']);
  for (const [i,bytes] of [png,png,jpeg,webp,png,png].entries()) {
    assert(files[i] instanceof File);
    assert.deepEqual(Buffer.from(await files[i].arrayBuffer()), bytes);
  }
  for (const [ext,dir] of [['docx','word'],['xlsx','xl']]) {
    const [img]=await read(zip([{path:media(2,dir),body:png}]),ext);
    assert.equal(img.name,'image2.png');
  }
  assert.deepEqual(await read(zip([{path:'word/media/image1.svg'}]),'docx'),[]);
  assert.equal((await read(zip(Array.from({length:26},(_,i)=>pngEntry(i))))).length,26);
  await assert.rejects(read(zip(Array.from({length:27},(_,i)=>pngEntry(i)))),/26/);
  await assert.rejects(read(ordinary,'pptm'),/请选择/);
  await assert.rejects(read(ordinary.subarray(0,ordinary.length-1)),/异常/);
  await assert.rejects(read(Buffer.from('d0cf11e0a1b11ae1','hex')),/加密/);
  await assert.rejects(extract({name:'big.docx',size:128*1024**2+1,arrayBuffer(){throw Error()}}),/128 MiB/);
  const bad = [
    [[{...pngEntry(1),encrypted:true}],/加密/],
    [[{...pngEntry(1),crc:1}],/校验/],
    [[pngEntry(1),{path:'PPT/media/IMAGE1.PNG',body:png}],/重复/],
    [[{path:'ppt/media/../image1.png'}],/路径/],
    [[{path:'ppt/vbaProject.bin'}],/宏/],
    [[{path:'ppt/media/empty.png',body:Buffer.alloc(0)}],/空图片/],
    [[{path:media(1),body:jpeg}],/格式/],
    [[{...pngEntry(1),deflate:true,declared:png.length+1}],/长度/],
    [[{...pngEntry(1),deflate:true,declared:png.length-1}],/长度/],
    [[{...pngEntry(1),deflate:true,declared:32*1024**2},pngEntry(2)],/32 MiB/],
    [[{path:media(1),body:Buffer.alloc(1024*1024),deflate:true,declared:1}],/解压/]
  ];
  for (const [entries,pattern] of bad) await assert.rejects(read(zip(entries)),pattern);
  const altered=zip([pngEntry(1)]);
  altered[30] ^= 1;
  await assert.rejects(read(altered),/异常/);
  const clipped=zip([pngEntry(1)]);
  clipped.writeUInt32LE(0xffffffff,clipped.length-6);
  await assert.rejects(read(clipped),/目录/);
  let seed = 42;
  const tail = Buffer.alloc(9000);
  for (let i=0; i<tail.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    tail[i] = seed >>> 24;
  }
  const large = Buffer.concat([png,tail]);
  assert(zlib.deflateRawSync(large).length > 8192);
  const [streamed] = await read(zip([{path:media(1),body:large,deflate:true}]));
  assert.deepEqual(Buffer.from(await streamed.arrayBuffer()),large);
  console.log('Office media tests passed: 3 formats, ZIP variants, names, bounds and malformed input.');
}
main().catch(err=>{console.error(err);process.exitCode=1;});
