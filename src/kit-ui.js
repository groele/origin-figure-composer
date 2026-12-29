// Navigating never creates a document or replaces a local image.
const WorkbenchTools=(()=>{
  'use strict';
  const el=id=>document.getElementById(id);
  const map=el('toolMap');
  function mount({switchMode,busy,say}){
    el('mapLaunch').onclick=()=>{
      if(busy())return;
      map.showModal();
      map.scrollTop=0;
    };
    el('mapClose').onclick=()=>map.close();
    el('openScripts').onclick=()=>{
      const scripts=el('mapScripts');
      scripts.open=true;
      scripts.scrollIntoView({block:'end'});
    };
    for(const button of map.querySelectorAll('[data-jump]')){
      button.onclick=()=>{
        map.close();
        const id=button.dataset.jump;
        switchMode(id.startsWith('mc'));
        let target=el(id);
        if(target.tagName==='DETAILS'){
          target.open=true;
          target=target.querySelector('summary');
        }else if(id==='mcAxisSetup'&&target.disabled){
          say('标定前，请先导入图片并选择「完整显示」。也可先打开四图对齐示例。');
          target=el('mcAdd');
        }else if(id==='quickLayout')target=target.querySelector('select');
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'center'});
      };
    }
  }
  function rank(state,slots,measure){
    const panels=slots.map(({photo,axis,caption})=>({w:photo.w,h:photo.h,axis,caption}));
    return FigureKit.recommend({...state,panels,axisMode:panels.some(p=>p.axis)?state.axisMode:'off',priority:el('mcPriority').value},measure);
  }
  function renderSuggestions(state,frames,measure,apply){
    const menu=el('mcSuggest');
    if(!menu.open)return;
    const area=el('mcChoices'),note=el('mcChoiceHint');
    area.replaceChildren();
    // Active frames only. Never change crop rectangles or pull in spare images.
    const full=frames.filter(f=>f.slot.photo);
    if(!full.length){note.textContent='导入图片后可比较不同版式。';return}
    if(full.some(f=>f.slot.fit==='cover')){
      note.textContent='改版式可能改变裁剪范围。要参与推荐，请将当前图片切换到完整显示。';return;
    }
    if(frames.some(f=>!f.slot.photo&&f.slot.caption)){
      note.textContent='请先为已有标题的空位补图或移除标题。';return;
    }
    let choices;
    try{
      choices=rank(state,full.map(f=>f.slot),measure);
    }catch(e){note.textContent=e.message;return}
    note.textContent=choices.length?'比较 '+choices.length+' 种可用版式。占比按图像面积计算，保持图序和标定，不含候选区。':
      '暂时无法排入，请缩短标题或调整纸张和字号。';
    for(const {pattern,coverage,report} of choices.slice(0,3)){
      const plan=Mosaic.plan({...state,pattern});
      const button=document.createElement('button');
      const current=state.pattern===pattern;
      button.dataset.pattern=pattern;
      button.setAttribute('aria-pressed',String(current));
      button.innerHTML='<svg aria-hidden="true" viewBox="0 0 '+state.width+' '+state.height+'">'+
        plan.frames.map(f=>'<rect x="'+f.x+'" y="'+f.y+'" width="'+f.w+'" height="'+f.h+'" rx=".9" stroke="white" stroke-width="2"/>').join('')+'</svg>';
      const info=document.createElement('span'),sub=document.createElement('small');
      info.textContent=(current?'当前 · ':'')+'占比 '+(100*coverage).toFixed(1)+'%';
      sub.textContent=report.summary.lowDpi?report.summary.lowDpi+' 张清晰度偏低':'最低 '+Math.floor(report.summary.minDpi)+' DPI';
      info.append(sub);button.append(info);
      button.title=plan.rows+' 行 × '+plan.cols+' 列　'+pattern;
      button.onclick=()=>{if(!current)apply(pattern,full.map(f=>f.slot))};
      area.append(button);
    }
  }
  return Object.freeze({mount,rank,renderSuggestions,isOpen:()=>map.open});
})();
