// Retain each preview group and its image node across geometry-only edits.
// The downloadable SVG is built separately, without file URLs or UI markers.
const FigurePreview = (() => {
  'use strict';
  const svgNS='http://www.w3.org/2000/svg';
  function attr(el,key,value){
    const next=typeof value==='number'?String(Number(value.toFixed(3))):value;
    if(el.getAttribute(key)!==next)el.setAttribute(key,next);
  }
  function create(parent,name,attributes={}){
    const el=document.createElementNS(svgNS,name);
    for(const [key,value] of Object.entries(attributes))attr(el,key,value);
    parent.append(el);
    return el;
  }
  function box(el,{x,y,w,h}){
    attr(el,'x',x);attr(el,'y',y);attr(el,'width',w);attr(el,'height',h);
  }
  function text(el,value,x,y,size){
    if(el.textContent!==value)el.textContent=value;
    if(!value)return;
    attr(el,'x',x);attr(el,'y',y);attr(el,'font-size',size);
  }
  function panel(view,i){
    const g=create(view,'g',{role:'button',tabindex:'0','aria-pressed':'false','data-panel':String(i)});
    const hit=create(g,'rect',{fill:'transparent'});
    const label=create(g,'text',{'font-weight':'bold','font-family':'Arial,sans-serif'});
    const caption=create(g,'text',{'font-family':'Arial,sans-serif'});
    const content=create(g,'g');
    const guide=create(g,'rect',{class:'mc-axis-guide',fill:'none',stroke:'#ed6515',
      'vector-effect':'non-scaling-stroke','stroke-dasharray':'6 3','stroke-width':'1.7','pointer-events':'none'});
    const outline=create(g,'rect',{class:'mc-outline',fill:'none',stroke:'#099582','stroke-width':'2',
                                 'vector-effect':'non-scaling-stroke'});
    let image=null,clip=null,blank=null,placeholder=null;
    function update(f,fg,size){
      const {area,slot,source}=f;
      attr(g,'aria-label','面板 '+f.id);
      attr(g,'fill',fg);
      box(hit,f);box(outline,f);
      attr(guide,'display',f.axisMm?'inline':'none');
      if(f.axisMm)box(guide,f.axisMm);
      const y=f.y+size*1.07;
      text(label,f.tag,f.x,y,size);
      text(caption,slot.caption,f.x+f.offset,y,size);
      if(!f.box){
        if(!blank){
          content.replaceChildren();image=clip=null;
          blank=create(content,'rect',{class:'mc-blank',fill:'#f2f5f6',stroke:'#c2cecf',
            'stroke-width':'.24','stroke-dasharray':'1 1'});
          placeholder=create(content,'text',{fill:'#537670','text-anchor':'middle'});
        }
        const fs=Math.min(5,area.w*.22,area.h*.28);
        box(blank,area);
        text(placeholder,'＋ '+f.id,area.x+area.w/2,area.y+area.h/2+fs*.32,fs);
      }else{
        if(!image){
          content.replaceChildren();blank=placeholder=null;
          const id='mcClip'+i;
          clip=create(create(content,'clipPath',{id}),'rect');
          image=create(content,'image',{'clip-path':'url(#'+id+')',preserveAspectRatio:'none'});
        }
        const scale=f.box.w/source.w;
        box(clip,f.box);
        box(image,{x:f.box.x-source.x*scale,y:f.box.y-source.y*scale,
          w:slot.photo.w*scale,h:slot.photo.h*scale});
        attr(image,'href',slot.photo.url);
      }
    }
    return {g,update};
  }
  function mount(view) {
    const bg=create(view,'rect',{width:'100%',height:'100%'});
    const groups=[];
    function render(scene,state){
      attr(view,'viewBox','0 0 '+state.width+' '+state.height);
      view.style.aspectRatio=state.width+'/'+state.height;
      view.style.background=state.theme==='clear'?'#fafafa':'white';
      attr(bg,'fill',scene.bg);
      while(groups.length>scene.frames.length)groups.pop().g.remove();
      const size=state.pt*25.4/72;
      scene.frames.forEach((f,i)=>{
        if(!groups[i])groups.push(panel(view,i));
        groups[i].update(f,scene.fg,size);
      });
    }
    return Object.freeze({render});
  }
  return Object.freeze({mount});
})();
