// OFC 1.x metadata-only API. It never needs a filename, URL or actual pixels.
const FigureKit = (() => {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const mosaic = node ? require('./mosaic.js') : Mosaic;
  const scene = node ? require('./figure-scene.js') : FigureScene;
  const proof = node ? require('./proof.js') : FigureProof;
  const axes = node ? require('./axis-align.js') : FigureAxis;
  const recipe = node ? require('./recipe.js') : FigureRecipe;
  const letters='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const check=(condition,message)=>{if(!condition)throw new TypeError(message)};

  function normalize(options,measure){
    const {panels,axisMode='off',width=180,height=120,margin=7,gap=4,
      pt=10,dpi=300,labels='none',theme='light'}=options||{};
    check(Array.isArray(panels)&&panels.length>=1&&panels.length<=26,'请提供 1 至 26 张可见图片。');
    check(['width','height','text','off'].includes(axisMode),'轴框对齐方式无效。');
    const slots=Array.from(panels,p=>{
      check(p&&[p.w,p.h].every(n=>Number.isInteger(n)&&n>=1&&n<=16384)&&p.w*p.h<=32000000,
        '原图像素尺寸无效或过大。');
      const photo={w:p.w,h:p.h},caption=p.caption??'';
      check(typeof caption==='string'&&caption.length<=60&&!/[\x00-\x1f\ufffe\uffff]/.test(caption),'标题应为单行，最多 60 字符。');
      const slot={photo,caption,fit:'contain',x:50,y:50};
      if(p.axis!==undefined){
        check(axes.valid(p.axis,photo),'图片轴框标定无效。');
        slot.axis={...p.axis};
        check(axisMode!=='text'||slot.axis.textPx!=null,'请先补齐参考字高，或切换其他对齐方式。');
      }
      return slot;
    });
    check(axisMode==='off'||slots.some(s=>s.axis),'请先标定至少一张图。');
    check(slots.reduce((n,s)=>n+s.photo.w*s.photo.h,0)<=96000000,'原图像素合计超过 9600 万。');
    const state={width,height,margin,gap,pt,dpi,labels,theme,slots,axisMode};
    // Use a one-cell layout to validate page settings before searching.
    recipe.create({...state,pattern:'A'});
    const cache=new Map();
    function textWidth(text,bold){
      const key=(bold?'b':'r')+text;
      if(!cache.has(key)){
        check(typeof measure==='function','含标题或编号时，请提供文字宽度测量函数。');
        const w=measure(text,bold,pt);
        check(Number.isFinite(w)&&w>=0,'文字宽度必须为有限的非负毫米数。');
        cache.set(key,w);
      }
      return cache.get(key);
    }
    return {state,textWidth};
  }

  function evaluate(input,pattern){
    const {state,textWidth}=input;
    const layout={...state,pattern};
    const current=scene.compose(layout,textWidth);
    if(current.issues.length||current.frames.length!==state.slots.length)return null;
    let area=0,smallest=Infinity;
    for(const {box} of current.frames){
      const size=box.w*box.h;
      area+=size;
      smallest=Math.min(size,smallest);
    }
    const available=(state.width-2*state.margin)*(state.height-2*state.margin);
    return {pattern,coverage:area/available,minAreaMm2:smallest,report:proof.inspect(layout,current)};
  }

  function inspect(options,measure){
    const input=normalize(options,measure);
    const layout=mosaic.plan({...input.state,pattern:options.pattern});
    check(layout.ok&&layout.frames.length===input.state.slots.length,'版式无效或与图片数不符。');
    const result=evaluate(input,options.pattern);
    check(result,'图片无法排入该版式，请检查标题、页面和标定。');
    return result;
  }

  // Distribute spare columns across each row, giving the next column to
  // the panel with the most remaining natural width per occupied cell.
  function patterns(state,preferred){
    const n=state.slots.length;
    const choices=new Set();
    if(typeof preferred==='string'&&preferred.length<=100&&
      mosaic.plan({...state,pattern:preferred}).frames.length===n)choices.add(preferred);
    for(const t of mosaic.templates){
      if(new Set(t.pattern.replace(/[./]/g,'')).size===n)choices.add(t.pattern);
    }
    for(let rows=Math.ceil(n/8);rows<=Math.min(8,n);rows++){
      const smallest=Math.ceil(n/rows);
      choices.add(mosaic.grid(rows,smallest,n));
      const extra=n%rows;
      for(const flip of extra?[true,false]:[false]){
        const counts=Array.from({length:rows},(_,r)=>Math.floor(n/rows)+Number(flip?r>=rows-extra:r<extra));
        for(let cols=smallest;cols<=8;cols++){
          for(const weighted of [false,true]){
            let a=0;
            const lines=counts.map(count=>{
              const spans=Array(count).fill(1);
              const ratios=spans.map((_,i)=>{
                const p=state.slots[a+i].photo;
                return weighted?p.w/p.h:1;
              });
              for(let k=count;k<cols;k++){
                let best=0;
                for(let i=1;i<count;i++)if(ratios[i]/spans[i]>ratios[best]/spans[best])best=i;
                spans[best]++;
              }
              return spans.map(len=>letters[a++].repeat(len)).join('');
            });
            choices.add(lines.join('/'));
          }
        }
      }
    }
    return choices;
  }

  function recommend(options,measure){
    const input=normalize(options,measure), results=[];
    const {priority='balanced'}=options;
    check(['balanced','area','resolution'].includes(priority),'未知的推荐目标。');
    const s=input.state;
    const mean=(s.width-2*s.margin)*(s.height-2*s.margin)/s.slots.length;
    const seen=new Set();
    for(const pattern of patterns(s,options.pattern)){
      const choice=evaluate(input,pattern);
      if(!choice)continue;
      // Different letter grids frequently represent identical geometry.
      const key=choice.report.panels.map(p=>Object.values(p.frameMm).map(n=>n.toFixed(6)).join(',')).join('/');
      if(seen.has(key))continue;
      seen.add(key);
      const {coverage,minAreaMm2,report}=choice;
      const score=priority==='area'?coverage:0.62*coverage+0.38*minAreaMm2/mean;
      const low=report.summary.lowDpi;
      const penalty=priority==='resolution'?2*low:0;
      results.push({choice,rank:score-penalty});
    }
    results.sort((a,b)=>b.rank-a.rank);
    return results.map(r=>r.choice);
  }
  return Object.freeze({apiVersion:1,inspect,recommend});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FigureKit;
