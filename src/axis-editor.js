// Modal edits are staged separately from the project. Only Apply emits changes.
const AxisEditor = (() => {
  'use strict';
  const el=id=>document.getElementById('ax'+id);
  const dialog=el('Editor'), canvas=el('Canvas'), stage=el('Stage');
  const fields=['L','R','T','B','Text'].map(el);
  const corners=['lt','rt','rb','lb'].map(key=>{
    const circle=document.createElementNS('http://www.w3.org/2000/svg','circle');
    circle.dataset.corner=key;
    circle.setAttribute('vector-effect','non-scaling-stroke');
    el('Handles').append(circle);
    return circle;
  });
  const round=v=>Math.round(v*2)/2;
  const clip=(v,max)=>round(Math.max(0,Math.min(v,max)));
  let session=null, index=0, drag=null, measuring=false, panning=false, invalid=false, busy=false;
  const current=()=>session.items[index];
  const message=s=>{el('Message').textContent=s};
  function setTool(text,pan=false){
    measuring=text;
    panning=pan;
    canvas.classList.toggle('ax-pan',pan);
    el('Pan').setAttribute('aria-pressed',String(pan));
    el('Draw').setAttribute('aria-pressed',String(!pan&&!text));
    el('Type').setAttribute('aria-pressed',String(!pan&&text));
    el('Help').textContent=pan?'放大后拖动画面。再次点击「移动画面」返回上一工具。':text?
      '放大刻度，沿同一字符（如 0）的墨迹从顶到底拖一条线，略去上下空白。':
      '从轴框一角拖至对角，或拖动圆点微调。L 形轴请沿两条轴线的端点补全矩形。';
    if(!text)el('Measure').removeAttribute('d');
  }
  el('Draw').onclick=()=>setTool(false);
  el('Type').onclick=()=>setTool(true);
  el('Pan').onclick=()=>setTool(measuring,!panning);

  function paint(a){
    const {w,h}=current().photo;
    el('Box').setAttribute('display',a?'inline':'none');
    if(!a)return;
    const {x,y,w:aw,h:ah}=a,r=x+aw,b=y+ah;
    el('Shade').setAttribute('d','M0 0H'+w+'V'+h+'H0Z M'+x+' '+y+'H'+r+'V'+b+'H'+x+'Z');
    for(const [key,val] of Object.entries({x,y,width:aw,height:ah}))el('Frame').setAttribute(key,val);
    const radius=5.5*w/Math.max(1,canvas.getBoundingClientRect().width);
    for(const node of corners){
      node.setAttribute('cx',node.dataset.corner[0]==='l'?x:r);
      node.setAttribute('cy',node.dataset.corner[1]==='t'?y:b);
      node.setAttribute('r',radius);
    }
  }
  function size(){
    if(!dialog.open||!session)return;
    const {w,h}=current().photo;
    const k=Math.min((stage.clientWidth-12)/w,(stage.clientHeight-12)/h)*Number(el('Zoom').value);
    canvas.style.width=w*k+'px';canvas.style.height=h*k+'px';
    paint(current().axis);
  }
  new ResizeObserver(size).observe(stage);
  el('Zoom').onchange=()=>{
    const x=(stage.scrollLeft+stage.clientWidth/2)/stage.scrollWidth;
    const y=(stage.scrollTop+stage.clientHeight/2)/stage.scrollHeight;
    size();
    stage.scrollLeft=x*stage.scrollWidth-stage.clientWidth/2;
    stage.scrollTop=y*stage.scrollHeight-stage.clientHeight/2;
  };
  function update(){
    const marked=session.items.filter(s=>s.axis);
    el('Progress').textContent='已标定 '+marked.length+' / '+session.items.length;
    const missing=el('Mode').value==='text'?marked.filter(s=>s.axis.textPx==null).map(s=>s.id):[];
    el('Error').textContent=invalid?'请填完整且有效的边界，轴框宽高至少 2 px。参考字高须在 1 px 和图高之间。':
      missing.length?'请补测面板 '+missing.join('、')+' 的参考字高，或改用轴框等宽。':'';
    el('Apply').disabled=busy||invalid||missing.length>0;
    el('All').disabled=busy||invalid||marked.length===session.items.length;
    el('Find').disabled=busy;
    el('Clear').disabled=busy||(!current().axis&&!invalid);
    el('Type').disabled=busy||invalid||!current().axis;
    for(const [i,node] of Array.from(el('List').children).entries()){
      node.disabled=busy||invalid;
      node.setAttribute('aria-pressed',String(i===index));
      node.dataset.marked=String(!!session.items[i].axis);
    }
  }
  function display(){
    const a=current().axis;
    const values=a?[a.x,a.x+a.w,a.y,a.y+a.h,a.textPx??'']:['','','','',''];
    fields.forEach((input,i)=>{input.value=values[i]});
    invalid=false;
    paint(a);
    update();
  }
  function read(){
    const [x,right,y,bottom,textPx]=fields.map(f=>f.valueAsNumber);
    const axis={x,y,w:right-x,h:bottom-y};
    if(fields[4].value!==''||fields[4].validity.badInput)axis.textPx=textPx;
    invalid=!FigureAxis.valid(axis,current().photo);
    if(!invalid){
      current().axis=axis;
      paint(axis);
    }
    update();
  }
  fields.forEach(input=>input.oninput=read);
  el('Mode').onchange=update;
  function show(i){
    index=i;drag=null;
    const {photo,id}=current();
    el('Current').textContent='面板 '+id+' · '+photo.w+' × '+photo.h+' px';
    canvas.setAttribute('viewBox','0 0 '+photo.w+' '+photo.h);
    el('Image').setAttribute('href',photo.url);
    el('Image').setAttribute('width',photo.w);
    el('Image').setAttribute('height',photo.h);
    fields.forEach((f,j)=>{f.max=j<2?photo.w:photo.h});
    el('Zoom').value='1';stage.scrollTop=stage.scrollLeft=0;
    setTool(false);size();display();
  }
  el('Clear').onclick=()=>{
    current().axis=null;
    setTool(false);display();
    message('该图将按普通图片放置。点击确认后生效。');
  };
  function point(e){
    const {w,h}=current().photo;
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(canvas.getScreenCTM().inverse());
    return {x:clip(p.x,w),y:clip(p.y,h)};
  }
  canvas.onpointerdown=e=>{
    if(busy||drag||e.button!==0||!e.isPrimary)return;
    const corner=e.target.dataset.corner,a=current().axis, origin=point(e);
    const handle=corner&&a&&!measuring&&!panning;
    const start=handle?
      {x:corner[0]==='l'?a.x+a.w:a.x,y:corner[1]==='t'?a.y+a.h:a.y}:origin;
    const center=handle?{x:corner[0]==='l'?a.x:a.x+a.w,y:corner[1]==='t'?a.y:a.y+a.h}:null;
    drag={start,origin,center,pointer:e.pointerId,clientX:e.clientX,clientY:e.clientY,
      left:stage.scrollLeft,top:stage.scrollTop};
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  function move(e,finish=false){
    if(!drag||e.pointerId!==drag.pointer)return;
    if(panning){
      stage.scrollLeft=drag.left-(e.clientX-drag.clientX);
      stage.scrollTop=drag.top-(e.clientY-drag.clientY);
      if(finish)drag=null;
      return;
    }
    const {start:s,origin,center}=drag,p=point(e);
    if(center){
      // Preserve the grab offset on a large handle. A click must not move
      // the calibrated edge or quantize a previously typed coordinate.
      if(p.x===origin.x&&p.y===origin.y){
        paint(current().axis);
        if(finish)drag=null;
        return;
      }
      p.x=Math.max(0,Math.min(current().photo.w,center.x+(p.x-origin.x)));
      p.y=Math.max(0,Math.min(current().photo.h,center.y+(p.y-origin.y)));
    }
    if(measuring){
      el('Measure').setAttribute('d','M'+s.x+' '+s.y+'V'+p.y);
      if(finish&&Math.abs(p.y-s.y)>=1){
        el('Text').value=Math.abs(p.y-s.y);
        read();
      }
    }else{
      const a={x:Math.min(s.x,p.x),y:Math.min(s.y,p.y),w:Math.abs(s.x-p.x),h:Math.abs(s.y-p.y)};
      if(current().axis?.textPx)a.textPx=current().axis.textPx;
      if(finish){
        if(FigureAxis.valid(a,current().photo)){current().axis=a;display()}
        else paint(current().axis);
      }else paint(a);
    }
    if(finish)drag=null;
  }
  canvas.onpointermove=e=>move(e);
  canvas.onpointerup=e=>move(e,true);
  canvas.onlostpointercapture=()=>{
    if(drag&&session){drag=null;paint(current().axis);el('Measure').removeAttribute('d')}
  };
  async function locate(photo,scanner){
    const img=new Image();img.src=photo.url;await img.decode();
    const c=document.createElement('canvas');
    const k=Math.min(1,1200/Math.max(photo.w,photo.h));
    c.width=Math.max(1,Math.round(photo.w*k));c.height=Math.max(1,Math.round(photo.h*k));
    try{
      const ctx=c.getContext('2d');
      ctx.drawImage(img,0,0,c.width,c.height);
      const a=await scanner.scan(ctx,c.width,c.height);
      if(!a)return null;
      const sx=photo.w/c.width,sy=photo.h/c.height;
      // The detector reports pixel centres; SVG uses pixel-edge coordinates.
      const x=clip((a.x+.5)*sx,photo.w),y=clip((a.y+.5)*sy,photo.h);
      const result={x,y,w:clip((a.x+a.w+.5)*sx,photo.w)-x,h:clip((a.y+a.h+.5)*sy,photo.h)-y};
      return FigureAxis.valid(result,photo)?result:null;
    }finally{c.width=c.height=0}
  }
  async function suggest(all){
    if(busy)return;
    const active=session;
    const items=all?session.items.filter(s=>!s.axis):[current()];
    busy=true;el('Main').inert=true;update();
    const scanner=active.scanner=AxisScan.start();
    let count=0;
    try{
      for(const [i,item] of items.entries()){
        message('正在本地分析 '+(i+1)+' / '+items.length+' …');
        const a=await locate(item.photo,scanner);
        if(session!==active||!dialog.open)return;
        if(a){
          if(item.axis?.textPx)a.textPx=item.axis.textPx;
          item.axis=a;count++;
        }
      }
      message(count?'已找到 '+count+' / '+items.length+' 个候选框。请逐图核对橙色边界，未识别的图可手动框选。':
        '未识别到可靠的轴框，原标定保持不变。请拖动框选或输入边界。');
    }catch{
      if(session===active)message('图像分析未完成，请手动标定。');
    }finally{
      scanner.stop();
      delete active.scanner;
      if(session===active){busy=false;el('Main').inert=false;setTool(false);display()}
    }
  }
  el('All').onclick=()=>suggest(true);
  el('Find').onclick=()=>suggest(false);
  function close(){
    session?.scanner?.stop();
    session=null;drag=null;busy=false;el('Main').inert=false;
    el('Image').removeAttribute('href');
    dialog.close();
  }
  dialog.oncancel=e=>{e.preventDefault();close()};
  el('Close').onclick=el('Cancel').onclick=close;
  el('Apply').onclick=()=>{
    if(invalid||busy||!session)return;
    const {items,commit}=session;
    const mode=items.some(item=>item.axis)?el('Mode').value:'off';
    close();commit(items,mode);
  };
  function open(frames,selected,mode,commit){
    const items=frames.flatMap(({slot,id},i)=>slot.photo&&slot.fit!=='cover'?
      [{id,i,photo:slot.photo,axis:slot.axis?{...slot.axis}:null}]:[]);
    if(!items.length||dialog.open)return;
    session={items,commit};
    el('Mode').value=mode==='off'&&!items.some(s=>s.axis)?'width':mode;
    el('List').replaceChildren();
    for(const [i,item] of items.entries()){
      const b=document.createElement('button');
      b.textContent=item.id;b.onclick=()=>show(i);
      el('List').append(b);
    }
    message('仅显示当前版式中完整显示的图片，跳过候选区和铺满裁剪图。自动定位结果需要人工复核。');
    dialog.showModal();
    show(Math.max(0,items.findIndex(s=>s.i===selected)));
  }
  return Object.freeze({open,isOpen:()=>dialog.open});
})();
