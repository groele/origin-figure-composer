// A review can only reorder known findings and point to an existing layout.
// No network calls, free-form model output, filenames, pixels or captions.
const FigureReview = (() => {
  'use strict';
  const advice = Object.freeze({
    MISSING: '缺少图片。请补图或缩减版式后再导出。',
    LAYOUT: '存在排版冲突。请按预览下方的提示调整标题、可用空间或标定。',
    LOW_DPI: '有效 DPI 低于目标。按印前检查中的建议像素更换原图，或减小成品中的图片尺寸。',
    CROP: '部分原图已被裁掉。请检查刻度、图例和比例尺，必要时改为完整显示。',
    AXIS_MISSING: '未参与轴框比较。如需对齐，请完整显示这些图并补标轴框。',
    AXIS_WIDTH: '轴框宽差超过 0.10 mm。需统一横向尺寸时，请核对标定并选「轴框等宽」。',
    AXIS_HEIGHT: '轴框高差超过 0.10 mm。可选「轴框等高」。还要保持等宽时，请先统一源图轴框比例。',
    TEXT_MISSING: '缺少参考字高。请在各图上测量同一字体、同一字符的墨迹高度。',
    TEXT_HEIGHT: '参考字高差超过 0.10 mm。可选「参考字等高」，或按字号建议调整源图后复测。'
  });

  function requireValid(ok, message='检查数据无效，请重新检查当前拼图。'){
    if(!ok) throw new TypeError(message);
  }
  function validId(id){
    return typeof id==='string' && /^[a-f0-9]{32}$/.test(id);
  }
  function panelId(id){
    return typeof id==='string' && /^[A-Z]$/.test(id);
  }
  function number(n, max=Number.MAX_SAFE_INTEGER){
    requireValid(Number.isFinite(n) && n>=0 && n<=max);
    return Number(n.toFixed(3));
  }
  function panel(p){
    requireValid(panelId(p.id) && typeof p.missing==='boolean');
    const axis=p.missing?null:p.axisMm;
    return {
      id:p.id,
      dpi:p.missing?null:number(p.dpi),
      visible:p.missing?0:number(p.visiblePercent,100),
      axisWidth:axis?number(axis.w,1000+1e-9):null,
      axisHeight:axis?number(axis.h,1000+1e-9):null,
      textHeight:axis && p.textMm!=null?number(p.textMm,1000+1e-9):null
    };
  }
  function candidate(choice,i,count){
    const {minDpi,lowDpi}=choice.report.summary;
    requireValid(Number.isInteger(lowDpi) && lowDpi>=0 && lowDpi<=count);
    // Coverage is a fraction in FigureKit. Ignore only floating-point noise
    // at the full-area boundary before converting it to a percentage.
    const fraction=choice.coverage;
    requireValid(Number.isFinite(fraction) && fraction>=0 && fraction<=1+1e-9);
    return {id:'L'+(i+1),coverage:number(Math.min(1,fraction)*100),minDpi:number(minDpi),lowDpi};
  }

  function findings(proof){
    const rows=proof.panels, placed=rows.filter(p=>!p.missing);
    const marked=placed.filter(p=>p.axisMm), measured=marked.filter(p=>p.textMm!=null);
    const out=[];
    const add=(code,items)=>{
      if(items.length) out.push({code,panels:items.map(p=>p.id)});
    };
    function spread(code,items,get){
      if(items.length<2) return;
      const values=items.map(get);
      if(Math.max(...values)-Math.min(...values)>.1+1e-9) add(code,items);
    }
    // Order blockers before print warnings and optional comparisons. Use
    // full-precision proof values, even when display rounding hides a gap.
    add('MISSING',rows.filter(p=>p.missing));
    if(proof.summary.layoutIssues) out.push({code:'LAYOUT',panels:[]});
    add('LOW_DPI',placed.filter(p=>p.dpi<proof.targetDpi));
    add('CROP',placed.filter(p=>p.cropped));
    if(marked.length) add('AXIS_MISSING',placed.filter(p=>!p.axisMm));
    spread('AXIS_WIDTH',marked,p=>p.axisMm.w);
    spread('AXIS_HEIGHT',marked,p=>p.axisMm.h);
    if(measured.length) add('TEXT_MISSING',marked.filter(p=>p.textMm==null));
    spread('TEXT_HEIGHT',measured,p=>p.textMm);
    return out;
  }
  function create(proof,choices,requestId){
    requireValid(validId(requestId) && proof?.format==='OFC-proof-1');
    requireValid([96,150,300,600,1200].includes(proof.targetDpi));
    requireValid(Array.isArray(proof.panels) && proof.panels.length>=1 && proof.panels.length<=26);
    requireValid(Array.isArray(choices) && choices.length<=3);
    const panels=Array.from(proof.panels,panel);
    requireValid(new Set(panels.map(p=>p.id)).size===panels.length);
    return {format:'OFC-review-1',requestId,dpi:proof.targetDpi,panels,
      candidates:Array.from(choices,(choice,i)=>candidate(choice,i,panels.length)),issues:findings(proof)};
  }
  function describe(issue){
    requireValid(typeof issue?.code==='string' && Object.hasOwn(advice,issue.code) &&
      Array.isArray(issue.panels) && issue.panels.length<=26 && issue.panels.every(panelId));
    const prefix=issue.panels.length?'面板 '+issue.panels.join('、')+' ':'';
    return prefix+advice[issue.code];
  }
  function check(packet,response){
    const keys=['format','requestId','provider','choice','priorities'];
    requireValid(packet?.format==='OFC-review-1' && validId(packet.requestId));
    requireValid(response && typeof response==='object' && !Array.isArray(response) &&
      Reflect.ownKeys(response).length===keys.length && keys.every(k=>Object.hasOwn(response,k)),
      '建议文件字段不完整或含额外内容。');
    const {format,requestId,provider,choice,priorities}=response;
    requireValid(format==='OFC-advice-1' && ['rules','openai','local'].includes(provider),
      '建议文件的版本或来源无效。');
    requireValid(requestId===packet.requestId,'建议与本次检查不匹配，请重新导出检查请求。');
    requireValid(choice===null || packet.candidates.some((p,i)=>p.id==='L'+(i+1) && choice===p.id),
      '建议选择了本次检查未提供的版式。');
    const pending=new Set(packet.issues.map(i=>i.code));
    requireValid(Array.isArray(priorities) && priorities.length===pending.size && pending.size<=9,
      '建议未完整列出本次检查发现的问题。');
    const order=Array.from(priorities);
    for(const code of order){
      requireValid(typeof code==='string' && Object.hasOwn(advice,code) && pending.delete(code),
        '建议包含重复或未知的问题。');
    }
    return {format,requestId,provider,choice,priorities:order};
  }
  return Object.freeze({create,describe,check});
})();
if(typeof module!=='undefined' && module.exports)module.exports=FigureReview;
