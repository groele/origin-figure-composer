// A single, opaque RGB page at the requested physical dimensions. Compression
// consumes bands, so no uncompressed second full-page buffer is needed.
const FigurePDF = (() => {
  'use strict';
  function pack(compressed,width,height,widthMm,heightMm){
    if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||
        width*height>32000000||!(compressed instanceof Blob)||!compressed.size||
        ![widthMm,heightMm].every(n=>Number.isFinite(n)&&n>=26&&n<=1000))
      throw new TypeError('无效的 PDF 页面或图像尺寸。');
    const points=mm=>(mm/25.4*72).toFixed(6);
    const w=points(widthMm),h=points(heightMm);
    const parts=[],offsets=[];
    let pos=0;
    function add(item){
      // All syntax is ASCII. Binary stream lengths are measured in bytes.
      parts.push(item);
      pos+=typeof item==='string'?item.length:item.size;
    }
    function object(body,stream){
      offsets.push(pos);
      add(offsets.length+' 0 obj\n<< '+body);
      if(stream){
        add(' /Length '+stream.size+' >>\nstream\n');
        add(stream);
        add('\nendstream');
      }else add(' >>');
      add('\nendobj\n');
    }
    add('%PDF-1.4\n');
    add(new Blob([new Uint8Array([37,226,227,207,211,10])]));
    object('/Type /Catalog /Pages 2 0 R');
    object('/Type /Pages /Count 1 /Kids [3 0 R]');
    object('/Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] '+
      '/Resources << /XObject << /Figure 4 0 R >> >> /Contents 5 0 R');
    object('/Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
      ' /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode',compressed);
    object('',new Blob(['q\n'+w+' 0 0 '+h+' 0 0 cm\n/Figure Do\nQ\n']));
    const start=pos;
    add('xref\n0 6\n0000000000 65535 f \n');
    for(const n of offsets)add(String(n).padStart(10,'0')+' 00000 n \n');
    add('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
    return new Blob(parts,{type:'application/pdf'});
  }

  async function render(ctx,width,height,widthMm,heightMm){
    if(typeof CompressionStream!=='function')throw new Error('请使用支持压缩流的新版浏览器。');
    const columnBytes=3*width;
    const rows=Math.max(1,Math.floor(512*1024/columnBytes));
    let y=0;
    const pixels=new ReadableStream({
      pull(controller){
        if(y>=height){controller.close();return}
        const n=Math.min(rows,height-y);
        const {data}=ctx.getImageData(0,y,width,n);
        const rgb=new Uint8Array(n*columnBytes);
        for(let i=0,j=0;i<data.length;i+=4){
          rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2];
        }
        controller.enqueue(rgb);
        y+=n;
      }
    });
    const bytes=await new Response(pixels.pipeThrough(new CompressionStream('deflate'))).blob();
    return pack(bytes,width,height,widthMm,heightMm);
  }
  return Object.freeze({render});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FigurePDF;
