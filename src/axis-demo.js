// Analytic signals for alignment practice. The axis coordinates describe the
// centre lines of the plot frame, in the original PNG's pixel coordinates.
const FigureAxisDemo = (() => {
  'use strict';
  const charts = Object.freeze([
    {caption:'正弦波', name:'sine', color:'#006e78', signed:true,
      x:132, y:22, w:560, h:336, right:34, bottom:85, font:27,
      signal:t => Math.sin(Math.PI*t/2)},
    {caption:'指数衰减', name:'decay', color:'#c65b23', signed:false,
      x:256, y:144, w:1000, h:600, right:198, bottom:174, font:35,
      signal:t => Math.exp(-t/2.4)},
    {caption:'高斯脉冲', name:'gaussian', color:'#165b88', signed:false,
      x:215, y:26, w:740, h:444, right:34, bottom:137, font:31,
      signal:t => Math.exp(-0.5 * ((t-4)/1.5)**2)},
    {caption:'阻尼振荡', name:'damped', color:'#b74e20', signed:true,
      x:176, y:42, w:860, h:516, right:108, bottom:156, font:38,
      signal:t => Math.exp(-t/4) * Math.cos(Math.PI*t)}
  ].map(Object.freeze));

  // Count rows of ink on the actual x-axis tick "0". CSS font size is the
  // em square, which is larger than the visible glyph and varies by font.
  function zeroHeight(ctx, x, baseline, font) {
    const {width,height,data} = ctx.getImageData(x-font,baseline-font,2*font,Math.ceil(1.2*font));
    let top = height, bottom = -1;
    for (let i=0; i<data.length; i+=4) {
      if (data[i] === 255) continue;
      const row = Math.floor(i/(4*width));
      top = Math.min(top,row);
      bottom = Math.max(bottom,row);
    }
    if (bottom < top) throw new Error('无法测量示例图刻度字符 0 的高度。');
    return bottom-top+1;
  }

  function render(ctx, chart) {
    const {x,y,w,h,font,signed,signal,color} = chart;
    const base = y+h, tick = Math.round(font*0.26);
    const ink = '#151d24';
    const baseline = base+Math.round(1.4*font);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
    ctx.font = font+'px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = ink;
    for (let i=0; i<=4; i++) ctx.fillText(String(i*2),x+w*i/4,baseline);
    const textPx = zeroHeight(ctx,x,baseline,font);

    ctx.textAlign = 'right';
    for (let i=0; i<=4; i++) {
      // Signed signals span ±1.2, positive signals span 0 to 1.2.
      const tenth = 12-i*(signed ? 6 : 3);
      const label = String(tenth/10).replace('-','−');
      ctx.fillText(label,x-Math.round(font*0.48),y+h*i/4+textPx/2);
    }
    ctx.textAlign = 'center';
    ctx.fillText('Time (s)',x+w/2,base+Math.round(2.58*font));
    ctx.save();
    ctx.translate(x-Math.round(font*3.05),y+h/2);
    ctx.rotate(-Math.PI/2);
    ctx.fillText('Signal (a.u.)',0,0);
    ctx.restore();

    ctx.lineWidth = w/580;
    ctx.strokeStyle = '#d7e0e4';
    ctx.beginPath();
    for (let i=1; i<4; i++) {
      const a = x+w*i/4, b = y+h*i/4;
      ctx.moveTo(a,y); ctx.lineTo(a,base);
      ctx.moveTo(x,b); ctx.lineTo(x+w,b);
    }
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.rect(x,y,w,h);
    ctx.clip();
    ctx.lineWidth = w/150;
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let i=0; i<=w; i++) {
      const v = signal(8*i/w);
      const py = y+h*(1.2-v)/(signed ? 2.4 : 1.2);
      if (i===0) ctx.moveTo(x,py);
      else ctx.lineTo(x+i,py);
    }
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#101315';
    ctx.lineWidth = Math.max(2,Math.round(w/340));
    ctx.strokeRect(x,y,w,h);
    ctx.beginPath();
    for (let i=0; i<=4; i++) {
      const a = x+w*i/4, b = y+h*i/4;
      ctx.moveTo(a,base); ctx.lineTo(a,base+tick);
      ctx.moveTo(x,b); ctx.lineTo(x-tick,b);
    }
    ctx.stroke();
    return {x,y,w,h,textPx};
  }

  async function create() {
    const items = [];
    const canvas = document.createElement('canvas');
    try {
      for (const chart of charts) {
        canvas.width = chart.x+chart.w+chart.right;
        canvas.height = chart.y+chart.h+chart.bottom;
        const ctx = canvas.getContext('2d',{willReadFrequently:true});
        if (!ctx) throw new Error('当前浏览器无法绘制示例图。');
        const axis = render(ctx,chart);
        const png = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
        if (!png) throw new Error('示例图生成失败，请检查可用内存。');
        const file = new File([png],'demo-'+chart.name+'.png',{type:'image/png',lastModified:0});
        items.push({file,axis,caption:chart.caption});
      }
    } finally {
      canvas.width = canvas.height = 0;
    }
    return items;
  }

  return Object.freeze({create,charts});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FigureAxisDemo;
