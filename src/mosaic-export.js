// Consume only the workbench's self-contained, trusted SVG. No remote assets.
const MosaicExport = (() => {
  'use strict';

  function dimensions(widthMm, heightMm, dpi) {
    if (![widthMm, heightMm, dpi].every(n => Number.isFinite(n) && n > 0))
      throw new Error('页面宽度、高度和 DPI 必须是大于零的有限数。');
    const ppm = Math.round(dpi / 0.0254);
    if (!ppm || ppm > 0xffffffff)
      throw new Error('该 DPI 超出 PNG 可记录的分辨率范围。');
    const width = Math.round(widthMm * dpi / 25.4);
    const height = Math.round(heightMm * dpi / 25.4);
    if (!width || !height)
      throw new Error('导出尺寸不足 1 像素，请增大页面尺寸或 DPI。');
    if (width > 16384 || height > 16384 || width * height > 32000000)
      throw new Error('PNG 单边最多 16384 像素，总计最多 3200 万像素。请减小页面尺寸或 DPI。');
    return {width, height};
  }

  function densityChunk(dpi) {
    // PNG pHYs stores whole pixels per metre, big-endian, unit code 1.
    const ppm = Math.round(dpi / 0.0254);
    const view = new DataView(new ArrayBuffer(21));
    view.setUint32(0, 9);
    view.setUint32(4, 0x70485973); // pHYs
    view.setUint32(8, ppm);
    view.setUint32(12, ppm);
    view.setUint8(16, 1);
    // The PNG checksum covers the chunk type and payload only.
    let crc = 0xffffffff;
    for (let i = 4; i < 17; ++i) {
      crc ^= view.getUint8(i);
      for (let j = 0; j < 8; ++j)
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    view.setUint32(17, ~crc);
    return view.buffer;
  }

  // Only read small headers. Keep compressed canvas pixels in the original Blob.
  async function setDensity(blob, width, height, dpi) {
    const head = new DataView(await blob.slice(0, 33).arrayBuffer());
    if (head.byteLength !== 33 || head.getUint32(0) !== 0x89504e47 ||
        head.getUint32(4) !== 0x0d0a1a0a || head.getUint32(8) !== 13 ||
        head.getUint32(12) !== 0x49484452 ||
        head.getUint32(16) !== width || head.getUint32(20) !== height)
      throw new Error('浏览器返回的 PNG 格式或像素尺寸不符合要求。');

    const parts = [blob.slice(0, 33), densityChunk(dpi)];
    let keep = 33, pos = 33;
    while (pos + 12 <= blob.size) {
      const chunk = new DataView(await blob.slice(pos, pos + 8).arrayBuffer());
      const next = pos + chunk.getUint32(0) + 12;
      const type = chunk.getUint32(4);
      if (next > blob.size) break;
      if (type === 0x49444154) { // pHYs must precede IDAT.
        parts.push(blob.slice(keep));
        return new Blob(parts, {type: 'image/png'});
      }
      if (type === 0x70485973) { // Remove any old browser-default pHYs.
        parts.push(blob.slice(keep, pos));
        keep = next;
      }
      pos = next;
    }
    throw new Error('浏览器未生成有效的 PNG 图像数据。');
  }

  function pixelSvg(svg, width, height) {
    // Set the rasterization viewport before decoding. Preserve viewBox and
    // nested image dimensions. The original downloadable SVG stays in mm.
    if (typeof svg !== 'string') throw new Error('缺少有效的 SVG 图形。');
    const match = /<svg\b[^>]*>/.exec(svg);
    if (!match) throw new Error('缺少 SVG 根节点。');
    const root = match[0].replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
    const sized = root.replace('<svg', '<svg width="' + width + '" height="' + height + '"');
    return new Blob([svg.slice(0, match.index), sized, svg.slice(match.index + match[0].length)],
                    {type: 'image/svg+xml;charset=utf-8'});
  }

  async function raster(svg, widthMm, heightMm, dpi, pdf) {
    const {width, height} = dimensions(widthMm, heightMm, dpi);
    const source = pixelSvg(svg, width, height);
    if (typeof document === 'undefined' || typeof Image === 'undefined' ||
        typeof URL === 'undefined' || !URL.createObjectURL)
      throw new Error('当前环境不支持 PNG 导出，请在现代浏览器中打开工作台。');

    let url, canvas, encoded;
    let problem = 'SVG 图形加载失败，请检查图片是否有效。';
    try {
      url = URL.createObjectURL(source);
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = url;
      });
      problem = '绘制失败，请降低 DPI 或换用支持该画布尺寸的浏览器。';
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(problem);
      if (pdf) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, width, height);
      if (pdf) {
        problem = 'PDF 编码失败，请使用新版浏览器或减小页面尺寸和 DPI。';
        return await FigurePDF.render(ctx, width, height, widthMm, heightMm);
      }
      problem = 'PNG 编码失败，请减小图片尺寸或降低 DPI 后重试。';
      encoded = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!encoded) throw new Error(problem);
    } catch (cause) {
      throw new Error(problem, {cause});
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (canvas) canvas.width = canvas.height = 0;
    }
    return setDensity(encoded, width, height, dpi);
  }

  const png = (svg, w, h, dpi) => raster(svg, w, h, dpi, false);
  const pdf = (svg, w, h, dpi) => raster(svg, w, h, dpi, true);
  return Object.freeze({dimensions, png, pdf});
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MosaicExport;
