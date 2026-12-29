'use strict';
// Run with node mosaic-export-test.js (Node >= 18). No DOM or packages needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {dimensions, png} = require('./mosaic-export.js');
const script = fs.readFileSync(require.resolve('./mosaic-export.js'), 'utf8');

assert.deepEqual(dimensions(180, 96, 300), {width:2126, height:1134});
assert.deepEqual(dimensions(180, 96, 600), {width:4252, height:2268});
assert.deepEqual(dimensions(25.4, 12.7, 600), {width:600, height:300});
assert.deepEqual(dimensions(800, 400, 254), {width:8000, height:4000});
assert.deepEqual(dimensions(1638.4, 100, 254), {width:16384, height:1000});
for (const args of [[800.1,400,254], [1638.5,100,254], [1,1638.5,254], [1,1,1],
                    [1e-6,1e-6,2e8], [1,1,0.001], [1,Number.MAX_VALUE,300]]) {
  assert.throws(() => dimensions(...args), /[\u4e00-\u9fff]/);
}
for (const value of [0,-1,NaN,Infinity,null,'96',undefined,{}]) {
  for (let i = 0; i < 3; i++) {
    const args = [180,96,300];
    args[i] = value;
    assert.throws(() => dimensions(...args), /有限数/);
  }
}

// 2 × 1 truecolour PNG. Reference pHYs chunks include independently computed
// checksums (zlib.crc32). Compare all bytes, not just the two density fields.
const bare = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==','base64');
const densities = {
  96:   '000000097048597300000ec400000ec401952b0e1b',
  300:  '000000097048597300002e2300002e230178a53f76',
  600:  '000000097048597300005c4600005c460114944341',
  1200: '00000009704859730000b88c0000b88c01ccf6bb2f'
};
const withDensity = dpi => Buffer.concat([bare.subarray(0,33),
  Buffer.from(densities[dpi],'hex'),bare.subarray(33)]);
const svg = '<?xml version="1.0"?><svg width="180mm" height="96mm" viewBox="0 0 180 96">' +
  '<image width="150" height="80"/><text>样图</text></svg>';

// Exercise the public Blob path. Only the device-specific code is substituted.
function mock(data, failure) {
  const state = {revoked:[], canvas:null};
  const ctx = {drawImage(image, ...args) { state.args = args; }};
  const sandbox = {
    Blob,
    URL: {
      createObjectURL(blob) { state.source = blob; return 'blob:preview'; },
      revokeObjectURL(url) { state.revoked.push(url); }
    },
    Image: class {
      set src(url) { state.url = url; failure === 'load' ? this.onerror() : this.onload(); }
    },
    document: {
      createElement() {
        return state.canvas = {
          getContext() { return failure === 'canvas' ? null : ctx; },
          toBlob(cb, type) {
            if (failure === 'throw') throw new Error('test');
            state.size = [this.width, this.height, type];
            cb(data ? new Blob([data], {type}) : null);
          }
        };
      }
    }
  };
  state.api = vm.runInNewContext(script + '\nMosaicExport', sandbox);
  return state;
}

async function check() {
  await assert.rejects(png('',180,96,300), /SVG/);
  await assert.rejects(png(svg,180,96,300), /浏览器/);
  for (const dpi of [96,300,600,1200]) {
    for (const source of [bare, withDensity(96)]) {
      const m = mock(source);
      const out = await m.api.png(svg, 50.8 / dpi, 25.4 / dpi, dpi);
      assert.equal(out.type, 'image/png');
      assert.deepEqual(Buffer.from(await out.arrayBuffer()), withDensity(dpi));
      assert.deepEqual(m.size,[2,1,'image/png']);
      assert.deepEqual(m.args,[0,0,2,1]);
      assert.equal(m.url, 'blob:preview');
      assert.deepEqual(m.revoked, ['blob:preview']);
      assert.equal(m.canvas.width,0);
      assert.equal(m.canvas.height,0);
      assert.equal(await m.source.text(),svg.replace('180mm','2').replace('96mm','1'));
    }
  }
  for (const [data, failure, detail] of [
    [bare,'load',/加载/], [bare,'canvas',/绘制/], [bare,'throw',/编码/],
    [null,'',/编码/], [bare.subarray(0,30),'',/格式/],
    [bare.subarray(0,46),'',/图像数据/], [bare,'mismatch',/像素尺寸/]
  ]) {
    const m = mock(data, failure);
    await assert.rejects(m.api.png(svg, failure === 'mismatch' ? 5.08 : 0.508, 0.254, 100), detail);
    assert.deepEqual(m.revoked,['blob:preview']);
    if (m.canvas) assert.equal(m.canvas.width,0);
  }
  console.log('Passed PNG pixel limits, pHYs and CRC at 4 densities, SVG root size, cleanup and error paths.');
}
check().catch(error => { console.error(error); process.exitCode = 1; });
