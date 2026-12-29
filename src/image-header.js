// Preflight the encoded frame before allocating a browser decoder. EXIF may
// swap the two axes without affecting the dimension or pixel-count limits.
// The caller still verifies actual decoded dimensions and handles decode errors.
const ImageHeader = (() => {
  'use strict';

  function expect(ok, message = '图片头部损坏或文件不完整。') {
    if (!ok) throw new Error(message);
  }
  const staticOnly = '不支持动画图片，请先导出为单帧 PNG、JPEG 或 WebP。';
  function dimensions(width, height, type) {
    expect(width > 0 && height > 0, '图片尺寸无效。');
    expect(width <= 16384 && height <= 16384 && width * height <= 32000000,
           '单张图片最多 3200 万像素，单边不超过 16384 像素。');
    return {width, height, type};
  }

  function png(v) {
    expect(v.byteLength >= 33 && v.getUint32(4) === 0x0d0a1a0a &&
           v.getUint32(8) === 13 && v.getUint32(12) === 0x49484452);
    const frame = dimensions(v.getUint32(16), v.getUint32(20), 'image/png');
    const bits = v.getUint8(24), color = v.getUint8(25);
    const depths = {0:[1,2,4,8,16], 2:[8,16], 3:[1,2,4,8], 4:[8,16], 6:[8,16]};
    expect(depths[color]?.includes(bits) && !v.getUint16(26) && v.getUint8(28) <= 1);
    let pixels = false;
    for (let p = 33; p + 12 <= v.byteLength;) {
      const len = v.getUint32(p), tag = v.getUint32(p+4);
      p += 12 + len;
      expect(p <= v.byteLength && tag !== 0x49484452);
      // acTL, fcTL and fdAT are APNG-specific.
      expect(tag !== 0x6163544c && tag !== 0x6663544c && tag !== 0x66644154, staticOnly);
      if (tag === 0x49444154 && len) pixels = true;
      if (tag === 0x49454e44) {
        expect(pixels && len === 0);
        return frame;
      }
    }
    expect(false);
  }

  function jpeg(v) {
    let frame;
    // Skip length-delimited segments, including EXIF thumbnails. Embedded
    // preview dimensions must never be used as the main image dimensions.
    for (let p = 2; p < v.byteLength;) {
      expect(v.getUint8(p) === 0xff);
      while (p < v.byteLength && v.getUint8(p) === 0xff) p++;
      expect(p < v.byteLength);
      const tag = v.getUint8(p++);
      if (tag === 0x01) continue;
      expect(tag && !(tag >= 0xd0 && tag <= 0xd9) && p + 2 <= v.byteLength);
      const len = v.getUint16(p);
      expect(len >= 2 && p + len <= v.byteLength);
      if (tag === 0xda) { // start of scan
        expect(frame && len >= 8 && len === 6 + 2 * v.getUint8(p+2) && p + len < v.byteLength);
        return frame;
      }
      if (tag >= 0xc0 && tag <= 0xcf && tag !== 0xc4 && tag !== 0xc8 && tag !== 0xcc) {
        expect(!frame && len >= 11 && len === 8 + 3 * v.getUint8(p+7));
        frame = dimensions(v.getUint16(p+5), v.getUint16(p+3), 'image/jpeg');
      }
      p += len;
    }
    expect(false);
  }

  function webp(v) {
    expect(v.byteLength >= 12 && v.getUint32(8) === 0x57454250);
    // Some encoders append padding after the declared RIFF payload.
    const limit = v.getUint32(4,true) + 8;
    expect(limit <= v.byteLength);
    const u24 = i => v.getUint16(i,true) + (v.getUint8(i+2) << 16);
    let canvas, frame;
    for (let p = 12; p < limit;) {
      expect(p + 8 <= limit);
      const tag = v.getUint32(p), len = v.getUint32(p+4,true), data = p + 8;
      p = data + len + (len & 1);
      expect(p <= limit);
      expect(tag !== 0x414e494d && tag !== 0x414e4d46, staticOnly); // ANIM / ANMF
      if (tag === 0x56503858) { // VP8X
        expect(data === 20 && len === 10);
        expect(!(v.getUint8(data) & 2), staticOnly);
        canvas = dimensions(1 + u24(data+4), 1 + u24(data+7), 'image/webp');
      } else if (tag === 0x56503820) { // VP8 key frame
        expect(!frame && len >= 10 && !(v.getUint8(data) & 1) && u24(data+3) === 0x2a019d);
        frame = dimensions(v.getUint16(data+6,true) & 0x3fff,
                           v.getUint16(data+8,true) & 0x3fff, 'image/webp');
      } else if (tag === 0x5650384c) { // VP8L
        expect(!frame && len >= 5 && v.getUint8(data) === 0x2f);
        const bits = v.getUint32(data+1,true);
        expect(!(bits >>> 29));
        frame = dimensions(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff), 'image/webp');
      }
    }
    expect(frame && (!canvas || (frame.width === canvas.width && frame.height === canvas.height)));
    return frame;
  }

  function check(bytes) {
    expect(bytes instanceof Uint8Array && bytes.length >= 4);
    const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if (v.getUint32(0) === 0x89504e47) return png(v);
    if (v.getUint16(0) === 0xffd8) return jpeg(v);
    if (v.getUint32(0) === 0x52494646) return webp(v);
    throw new Error('仅支持 PNG、JPEG 和 WebP 静态图片。');
  }

  return Object.freeze({check});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ImageHeader;
