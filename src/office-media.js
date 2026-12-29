// Extract static raster files from an OOXML ZIP. No relationship traversal,
// XML execution, external resources or filesystem paths are involved.
const OfficeMedia = (() => {
  'use strict';
  const MiB = 1024 * 1024;
  const roots = {pptx:'ppt', docx:'word', xlsx:'xl'};
  const types = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp'};
  const crcTable = Uint32Array.from({length:256}, (_, i) => {
    let n = i;
    for (let j = 0; j < 8; j++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n;
  });

  function checksum(bytes) {
    let n = 0xffffffff;
    for (const v of bytes) n = (n >>> 8) ^ crcTable[(n ^ v) & 255];
    return (n ^ 0xffffffff) >>> 0;
  }

  function check(ok, message = 'Office 压缩包结构异常或文件不完整。') {
    if (!ok) throw new Error(message);
  }

  function directory(bytes, root) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const u16 = i => view.getUint16(i, true);
    const u32 = i => view.getUint32(i, true);
    const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
    function nameAt(offset, length) {
      check(length > 0 && length <= 4096 && offset + length <= bytes.length);
      let name;
      try { name = decoder.decode(bytes.subarray(offset, offset + length)); }
      catch { throw new Error('Office 包内文件名编码无效。'); }
      check(!/[\x00-\x1f\\:]/.test(name) && !name.startsWith('/') &&
            !name.split('/').some(part => part === '..' || part === '.'),
            'Office 包含异常文件路径。');
      return name;
    }
    if (bytes.length >= 8 && u32(0) === 0xe011cfd0)
      throw new Error('不支持加密文档或旧版 Office 文件，请另存为未加密的新格式。');
    let end = bytes.length - 22;
    const min = Math.max(0, end - 65535);
    for (; end >= min; end--)
      if (u32(end) === 0x06054b50 && end + 22 + u16(end+20) === bytes.length) break;
    check(end >= min);
    const count = u16(end+10), start = u32(end+16);
    check(!u16(end+4) && !u16(end+6) && count === u16(end+8) &&
          count <= 16384 && start + u32(end+12) === end,
          'Office 文档目录异常、过大，或使用了不支持的分卷或 ZIP64 格式。');
    const names = new Set(), ranges = [], images = [];
    const pattern = new RegExp('^' + root + '/media/([^/]+)\\.(png|jpe?g|webp)$','i');
    let total = 0, pos = start;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50);
      const flags = u16(pos+8), method = u16(pos+10), crc = u32(pos+16);
      const size = u32(pos+20), raw = u32(pos+24), len = u16(pos+28);
      const local = u32(pos+42), next = pos + 46 + len + u16(pos+30) + u16(pos+32);
      check(next <= end && !u16(pos+34) && local + 30 <= start && u32(local) === 0x04034b50);
      check(!(flags & 0x2041) && !(u16(local+6) & 0x2041), '不能处理加密的 Office 文档。');
      check((flags & ~0x80e) === 0 && flags === u16(local+6) && method === u16(local+8));
      check((method === 0 && raw === size) || method === 8, 'Office 文档含不支持的压缩方式。');
      const path = nameAt(pos+46, len), key = path.toLowerCase();
      check(!names.has(key), 'Office 包中存在重复的文件名。');
      names.add(key);
      check(!/(^|\/)vbaproject\.bin$/.test(key), '不支持包含宏的 Office 文档。');
      check(len === u16(local+26) && path === nameAt(local+30, len));
      const data = local + 30 + len + u16(local+28);
      let limit = data + size;
      check(limit <= start && raw !== 0xffffffff);
      // A streaming writer may put the final CRC and sizes after the data.
      const match = at => u32(at) === crc && u32(at+4) === size && u32(at+8) === raw;
      if (flags & 8) {
        check([crc,size,raw].every((v,j) => !u32(local+14+4*j) || u32(local+14+4*j) === v));
        if (limit + 16 <= start && u32(limit) === 0x08074b50 && match(limit+4)) limit += 16;
        else { check(limit + 12 <= start && match(limit)); limit += 12; }
      } else check(match(local+14));
      ranges.push([local,limit]);
      const hit = pattern.exec(path);
      if (hit) {
        check(images.length < 26, '可提取的图片超过 26 张，请先拆分文档。');
        total += raw;
        check(total <= 32*MiB, '原图合计超过 32 MiB，请先拆分文档。');
        check(raw > 0 && size > 0, '文档中存在空图片。');
        images.push({stem:hit[1], ext:hit[2].toLowerCase(), method, crc, data, size, raw});
      }
      pos = next;
    }
    check(pos === end);
    ranges.sort((a,b) => a[0]-b[0]);
    for (let i=1; i<ranges.length; i++) check(ranges[i-1][1] <= ranges[i][0]);
    const order = new Intl.Collator('en', {numeric:true,sensitivity:'base'});
    return images.sort((a,b) => order.compare(a.stem,b.stem) || order.compare(a.ext,b.ext));
  }

  async function inflate(bytes, expected) {
    let stream;
    try { stream = new DecompressionStream('deflate-raw'); }
    catch { throw new Error('浏览器不支持 ZIP 解压，请使用较新的 Chrome、Edge 或 Firefox。'); }
    // Read chunks into a fixed-size destination. Never materialize unbounded
    // decompression output via Response.arrayBuffer() or a growing array.
    // Bound the input of each inflate step too. A single large compressed
    // chunk could otherwise queue many megabytes before read() can cancel.
    let cursor = 0;
    const source = new ReadableStream({
      pull(controller) {
        if (cursor >= bytes.length) controller.close();
        else {
          controller.enqueue(bytes.subarray(cursor, cursor + 4096));
          cursor += 4096;
        }
      }
    });
    const reader = source.pipeThrough(stream).getReader();
    const output = new Uint8Array(expected);
    let offset = 0;
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        if (offset + value.length > expected) {
          await reader.cancel();
          throw new Error();
        }
        output.set(value, offset);
        offset += value.length;
      }
    } catch { throw new Error('Office 图片解压失败或实际长度超过声明值。'); }
    finally { reader.releaseLock(); }
    check(offset === expected, '图片的实际长度与声明值不一致。');
    return output;
  }

  function signature(bytes, type) {
    if (type === 'image/png')
      return [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
    if (type === 'image/jpeg') return bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
    return String.fromCharCode(...bytes.subarray(0,4))==='RIFF' &&
           String.fromCharCode(...bytes.subarray(8,12))==='WEBP';
  }

  async function extract(file) {
    const format = typeof file?.name === 'string' && /\.(pptx|docx|xlsx)$/i.exec(file.name);
    check(format && typeof file.arrayBuffer === 'function', '请选择 .pptx、.docx 或 .xlsx 文档。');
    check(Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 128*MiB,
          'Office 文件不能为空或超过 128 MiB。');
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); }
    catch { throw new Error('无法读取 Office 文档，请检查本地文件是否可用。'); }
    check(bytes.length === file.size);
    const images = directory(bytes, roots[format[1].toLowerCase()]);
    const reserved = new Set();
    for (const img of images) {
      if (/^image[0-9]{1,12}$/i.test(img.stem)) {
        img.name = img.stem.toLowerCase() + '.' + img.ext;
        reserved.add(img.name);
      }
    }
    const files = [];
    let ordinal = 1;
    for (const img of images) {
      const packed = bytes.subarray(img.data,img.data+img.size);
      const raw = img.method === 0 ? packed : await inflate(packed,img.raw);
      check(checksum(raw) === img.crc, '原图校验失败，文档可能已损坏。');
      const type = types[img.ext];
      check(signature(raw,type), '图片格式与扩展名不一致，请检查文档。');
      if (!img.name) {
        do { img.name = 'image'+ordinal++ + '.' + img.ext; } while (reserved.has(img.name));
      }
      files.push(new File([raw],img.name,{type}));
    }
    return files;
  }
  return Object.freeze({extract});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OfficeMedia;
