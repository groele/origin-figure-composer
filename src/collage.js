// All photo state is local to this tab. Assets are shared across undo snapshots.
(() => {
  'use strict';
  const get = name => document.getElementById('mc'+name);
  const root = document.getElementById('collage');
  const view = get('View');
  const mm = 25.4/72;
  const maxBytes = 32 * 1024**2;
  const blank = () => ({photo:null,fit:'contain',x:50,y:50,caption:''});
  const initial = () => ({
    width:180,height:120,gap:4,margin:7,pattern:Mosaic.templates[0].pattern,
    axisMode:'off',labels:'lower',pt:10,theme:'light',dpi:300,slots:[blank(),blank(),blank()]
  });
  let state=initial(), selected=0, undo=[], redo=[], busy=false, dragging=null;
  const pool=new Set(), rasters=RasterCache.create();
  const preview=FigurePreview.mount(view);
  let rendered=null, proof=null, trayKeys=[], highlighted=-1;
  const num = n=>Number(n.toFixed(3));
  const escape = s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const validText = s=>typeof s==='string' && s.length<=60 && !/[\x00-\x1f\ufffe\uffff]/.test(s);
  const err = message=>{throw new Error(message)};
  const limits={width:[26,1000],height:[26,1000],margin:[0,200],gap:[0,200],pt:[5,60]};
  const upper = key => key[0].toUpperCase()+key.slice(1);
  const validN=(key,n)=>Number.isFinite(n) && n>=limits[key][0] && n<=limits[key][1] &&
    (key!=='pt'||Number.isInteger(n));
  const size = (s=state)=>s.slots.reduce((n,slot)=>n+(slot.photo?.file.size||0),0);
  const pixels = s=>s.slots.reduce((n,{photo})=>n+(photo?photo.w*photo.h:0),0);
  const snapshot=()=>({selected,state:{...state,slots:state.slots.map(s=>({...s}))}});
  const current=()=>state.slots[selected];
  function say(text,problem=false) {
    get('Status').textContent=text;
    get('Status').classList.toggle('problem',problem);
  }
  function clean() {
    const live=new Set([state,...undo.map(s=>s.state),...redo.map(s=>s.state)]
       .flatMap(s=>s.slots.map(v=>v.photo)).filter(Boolean));
    for(const photo of pool)if(!live.has(photo)){
      URL.revokeObjectURL(photo.url);
      rasters.remove(photo);pool.delete(photo);
    }
  }
  function trim() {
    // Keep ordinary edits cheap, bound photos retained by earlier projects.
    if(undo.length>35)undo.shift();
    clean();
    while(undo.length>1 && [...pool].reduce((n,p)=>n+p.file.size,0)>80*1024**2){
      undo.shift();clean();
    }
  }
  function edit(fn,text='已更新，可撤销。') {
    const before=snapshot();
    try{
      fn();
      const layout=Mosaic.plan(state);
      if(!layout.ok)err(layout.errors.join(' '));
      if(state.slots.length>26 || size()>maxBytes)err('每个方案最多 26 张图，原图合计最多 32 MiB。');
      if(pixels(state)>96000000)err('原图像素总量超过 9600 万，请降低输入图片分辨率。');
      while(state.slots.length<layout.frames.length)state.slots.push(blank());
      // Empty cells are meaningful inside the layout. Outside it, retain
      // only actual candidates, including those carrying just a caption.
      if(!state.slots.some(s=>s.axis))state.axisMode='off';
      const active=current();
      state.slots=state.slots.filter((slot,i)=>i<layout.frames.length||slot.photo||slot.caption);
      if(active&&state.slots.includes(active))selected=state.slots.indexOf(active);
      selected=Math.min(state.slots.length-1,Math.max(0,selected));
    } catch(e) {
      ({state,selected}=before); clean(); render(); say(e.message,true);return;
    }
    undo.push(before);redo=[];trim();render();say(text);
  }
  function rewind(from,to) {
    if(!from.length||busy)return;
    to.push(snapshot());({state,selected}=from.pop());render();say('已恢复布局和图片。');
  }
  function switchMode(collage) {
    if(busy)return;
    if(document.body.classList.contains('focus-view'))document.querySelector('.expand-view').click();
    root.hidden=!collage;
    document.body.classList.toggle('isCollage',collage);
    document.getElementById('tabCollage').setAttribute('aria-pressed',String(collage));
    document.getElementById('tabOrigin').setAttribute('aria-pressed',String(!collage));
    if(collage&&!rendered)render();
  }
  document.getElementById('tabCollage').onclick=()=>switchMode(true);
  document.getElementById('tabOrigin').onclick=()=>switchMode(false);
  get('Undo').onclick=()=>rewind(undo,redo);
  get('Redo').onclick=()=>rewind(redo,undo);
  get('ExportJump').onclick=()=>{
    get('Exports').focus({preventScroll:true});
    get('Exports').scrollIntoView({block:'center'});
  };
  document.addEventListener('keydown',e=>{
    if(root.hidden||busy||AxisEditor.isOpen()||WorkbenchTools.isOpen()||e.isComposing||e.target.closest('input,textarea,select,[contenteditable]'))return;
    if(e.ctrlKey||e.metaKey){
      const k=e.key.toLowerCase();
      if(k==='z'||k==='y'){e.preventDefault();if(k==='y'||e.shiftKey)rewind(redo,undo);else rewind(undo,redo)}
    }
  });
  async function run(message,fn){
    if(busy)return;
    busy=true;document.querySelector('header').inert=true;root.inert=true;root.setAttribute('aria-busy','true');
    say(message);
    try{await fn()}catch(e){say(e.message||'处理失败，请检查文件或换用较小图片。',true)}
    finally{busy=false;document.querySelector('header').inert=false;root.inert=false;root.removeAttribute('aria-busy');clean()}
  }
  function template(pattern) {
    edit(()=>{state.pattern=pattern;selected=0},'已应用版式，图片依次放入新面板，多余图片保留在候选区。');
  }
  function autoGrid(count) {
    const cols=Math.ceil(Math.sqrt(count));
    return Mosaic.grid(Math.ceil(count/cols),cols,count);
  }
  get('Arrange').onclick=()=>edit(()=>{
    const used=state.slots.filter(s=>s.photo);
    if(!used.length)err('请先添加图片。');
    const rest=state.slots.filter(s=>!s.photo&&s.caption);
    selected=Math.max(0,used.indexOf(current()));
    state.slots=used.concat(rest);
    state.pattern=autoGrid(used.length);
  },'已使用全部图片重新排版，含候选区图片。');
  Mosaic.templates.forEach(({name,pattern},i)=>{
    const b=document.createElement('button');
    b.setAttribute('aria-label',name);b.title=name;b.dataset.pattern=pattern;
    const plan=Mosaic.plan({width:48,height:36,gap:2,margin:0,pattern});
    b.innerHTML='<svg aria-hidden="true" viewBox="0 0 48 36">'+plan.frames.map(f=>
      '<rect x="'+f.x+'" y="'+f.y+'" width="'+f.w+'" height="'+f.h+'" rx="1.2"/>').join('')+'</svg>';
    b.onclick=()=>template(pattern);
    get('PickTemplates').append(b);
  });
  get('UsePattern').onclick=()=>{
    const pattern=get('Pattern').value.trim().toUpperCase().replace(/\r?\n/g,'/');
    const test=Mosaic.plan({...state,pattern});
    if(!test.ok){say(test.errors.join(' '),true);return}
    template(pattern);
  };
  get('Size').onchange=e=>edit(()=>{
    [state.width,state.height]=e.target.value.split('x').map(Number);
  });
  for(const key of Object.keys(limits)){
    const input=get(upper(key));
    input.onchange=()=>{
      const n=input.valueAsNumber;
      if(!input.checkValidity()||!validN(key,n)){
        input.value=state[key];say('超出范围或精度要求，已恢复原值。',true);return;
      }
      edit(()=>state[key]=n);
    };
  }
  for(const key of ['labels','theme','dpi'])get(upper(key)).onchange=e=>edit(()=>{
    state[key]=key==='dpi'?Number(e.target.value):e.target.value;
  });
  for(const key of ['fit','x','y','caption'])get(upper(key)).onchange=e=>edit(()=>{
    const value=e.target.value;
    if(key==='caption'&&!validText(value))err('请填写单行标题，最多 60 个字符。');
    current()[key]=key==='x'||key==='y'?Number(value):value.trim();
  });
  get('ApplyFit').onclick=()=>edit(()=>{
    const fit=current().fit;
    for(const {slot} of rendered.frames)slot.fit=fit;
  },'已更新当前版式，候选区保持不变。');
  function choose(i,focus=false) {
    if(i<0||i>=state.slots.length||busy)return;
    if(selected!==i){selected=i;showSelection()}
    if(focus)view.querySelector('[data-panel="'+i+'"]')?.focus();
  }
  function swap(i,j) {
    if(!Number.isInteger(i)||!Number.isInteger(j)||i===j||!state.slots[i]||!state.slots[j])return;
    edit(()=>{[state.slots[i],state.slots[j]]=[state.slots[j],state.slots[i]];selected=j},'图片、标题和裁剪设置已一起移动。');
  }
  get('Back').onclick=()=>swap(selected,selected-1);
  get('Next').onclick=()=>swap(selected,selected+1);
  get('Remove').onclick=()=>edit(()=>{state.slots[selected]=blank()},'已移除图片和标题，可撤销。');
  const idx=e=>Number(e.target.closest('[data-panel]')?.dataset.panel);
  view.onclick=e=>{const i=idx(e);if(Number.isInteger(i)&&i!==selected)choose(i)};
  view.ondblclick=e=>{if(Number.isInteger(idx(e)))get('Replacement').click()};
  view.onkeydown=e=>{
    const i=idx(e);
    if(!Number.isInteger(i))return;
    if(['Enter',' '].includes(e.key)){e.preventDefault();choose(i,true);get('Replacement').click()}
    if(['ArrowRight','ArrowLeft'].includes(e.key)){
      e.preventDefault();const j=i+(e.key==='ArrowRight'?1:-1);
      if(j>=0&&j<Mosaic.plan(state).frames.length)choose(j,true);
    }
  };
  function asData(file) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error('文件读取失败。'));
      reader.readAsDataURL(file);
    });
  }
  async function photoFrom(file,alreadyUsed=0){
    if(!file.size||file.size>maxBytes)err('输入图像为空或大于 32 MiB。');
    const {width,height,type}=ImageHeader.check(new Uint8Array(await file.arrayBuffer()));
    if(alreadyUsed+width*height>96000000)err('图片总像素超过 9600 万。请减小图片或拆分方案。');
    const blob=file.slice(0,file.size,type);
    const url=URL.createObjectURL(blob), img=new Image();
    try {
      img.src=url;
      await img.decode();
      const w=img.naturalWidth,h=img.naturalHeight;
      if(!((w===width&&h===height)||(w===height&&h===width)))err('图片解码尺寸异常，请重新导出原图。');
      const photo={name:file.name.slice(0,160),w,h,url,file:blob};
      pool.add(photo);return photo;
    } catch(e){
      URL.revokeObjectURL(url);err(e.name==='EncodingError'?'图片无法解码，请检查文件。':e.message);
    }
  }
  function importFiles(input,replace=false) {
    if(!input.length||busy)return;
    const files=Array.from(input);
    run('正在本地读取图片…',async()=>{
      const isOffice=files.some(f=>/\.(pptx|docx|xlsx)$/i.test(f.name));
      if(isOffice&&(files.length!==1||replace))err('请每次单独导入一份 Office 文档。');
      const media=isOffice?await OfficeMedia.extract(files[0]):files;
      if(!media.length)err('文档内未找到可提取的 PNG、JPEG 或 WebP 图片。');
      const count=state.slots.filter(s=>s.photo).length+(replace&&current().photo?-1:0)+media.length;
      if(count>26||media.length>26||media.reduce((a,f)=>a+f.size,0)+size()-(replace&&current().photo?current().photo.file.size:0)>maxBytes)
        err('方案最多容纳 26 张图，原图合计不超过 32 MiB。请分批创建拼图。');
      const photos=[];
      let sum=pixels(state)-(replace&&current().photo?current().photo.w*current().photo.h:0);
      for(const f of media){
        const item=await photoFrom(f,sum);
        sum+=item.w*item.h;
        photos.push(item);
      }
      const capacity=Mosaic.plan(state).frames.length;
      const keepSpare=state.slots.length>capacity;
      edit(()=>{
        let first;
        for(const photo of photos){
          let i=replace?selected:state.slots.findIndex((s,k)=>k<capacity&&!s.photo);
          if(i<0){i=state.slots.length;state.slots.push(blank())}
          if(first===undefined)first=i;
          const slot=state.slots[i];
          state.slots[i]=slot.photo?{...slot,photo,x:50,y:50}:{...slot,photo};
          delete state.slots[i].axis; // A measurement belongs to one original image only.
        }
        selected=first;
        if(!replace&&!keepSpare&&count>capacity)state.pattern=autoGrid(count);
      },'已读入 '+photos.length+' 张图片。'+(isOffice?'按内部媒体名排序，可能包含隐藏图片和裁切外内容。请复核。':'可拖动缩略项交换位置。'));
    });
  }
  for(const [button,file,replace] of [['Add','Files',false],['Office','OfficeFile',false],['Replace','Replacement',true]]){
    get(button).onclick=()=>get(file).click();
    get(file).onchange=e=>{importFiles(e.target.files,replace);e.target.value=''};
  }
  document.addEventListener('paste',e=>{
    if(root.hidden||busy||AxisEditor.isOpen()||WorkbenchTools.isOpen()||!e.clipboardData?.files.length)return;
    e.preventDefault();importFiles(e.clipboardData.files);
  });
  for(const name of ['dragover','drop'])document.addEventListener(name,e=>{
    if(e.dataTransfer?.types.includes('Files'))e.preventDefault();
  });
  root.ondragover=e=>{e.preventDefault();if(!AxisEditor.isOpen())get('Drop').classList.add('over')};
  root.ondragleave=e=>{if(!root.contains(e.relatedTarget))get('Drop').classList.remove('over')};
  root.ondrop=e=>{
    e.preventDefault();get('Drop').classList.remove('over');
    if(busy||AxisEditor.isOpen()||WorkbenchTools.isOpen()){dragging=null;return}
    if(dragging!==null)swap(dragging,idx(e));else importFiles(e.dataTransfer.files);
    dragging=null;
  };
  const downloads=new Map();
  function releaseDownload(url){
    clearTimeout(downloads.get(url));
    URL.revokeObjectURL(url);
    downloads.delete(url);
  }
  function saveAs(name,blob){
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.download=name;a.href=url;a.click();
    // Give the browser time to start saving without pinning every prior export.
    downloads.set(url,setTimeout(()=>releaseDownload(url),10000));
    if(downloads.size>3)releaseDownload(downloads.keys().next().value);
  }
  get('New').onclick=()=>edit(()=>{
    state=initial();selected=0;
  },'已新建空白拼图，可撤销恢复上一份。');
  const launch=document.getElementById('axisLaunch');
  function demo(){
    run('正在本地绘制四张函数示例图…',async()=>{
      const samples=await FigureAxisDemo.create(),slots=[];
      for(const {file,caption,axis} of samples){
        const photo=await photoFrom(file);
        if(!FigureAxis.valid(axis,photo))err('示例轴框数据无效。');
        slots.push({...blank(),photo,caption,axis});
      }
      edit(()=>{
        state={...initial(),height:136,pattern:'AB/CD',axisMode:'width',slots};selected=0;
      },'函数示例 · 切换对齐方式比较留白与字高。撤销可返回原拼图。');
    });
  }
  get('AxisDemo').onclick=demo;
  launch.onclick=()=>{
    if(busy)return;
    switchMode(true);
    if(!state.slots.some(s=>s.photo||s.caption))demo();
    window.scrollTo(0,0);
  };
  get('AxisSetup').onclick=()=>AxisEditor.open(rendered.frames,selected,state.axisMode,(items,mode)=>{
    edit(()=>{
      for(const {i,axis} of items){
        if(axis)state.slots[i].axis={...axis};
        else delete state.slots[i].axis;
      }
      state.axisMode=mode;
    },'已更新标定。对齐只缩放及平移整张图，辅助线不会导出。');
  });
  get('AxisMode').onchange=e=>edit(()=>state.axisMode=e.target.value);
  get('Guides').onchange=e=>view.classList.toggle('no-guides',!e.target.checked);
  get('SaveRecipe').onclick=()=>run('正在生成模板…',async()=>{
    const data=FigureRecipe.create(state);
    saveAs('figure-recipe.json',new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    say('已导出纯版式模板，不含原图、文件名、标题或图片专属标定。');
  });
  get('OpenRecipe').onclick=()=>get('RecipeFile').click();
  get('RecipeFile').onchange=e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    run('正在检查模板…',async()=>{
      if(file.size>32768)err('版式模板超过 32 KiB。请检查是否误选了拼图工程。');
      let recipe;
      try{recipe=JSON.parse(await file.text())}catch{err('模板无效，原拼图保持不变。')}
      const next=FigureRecipe.apply(recipe,state);
      edit(()=>{state=next;selected=0},'已套用版式，保留图片顺序和本地标题。请核对候选图片与裁剪位置。');
    });
  };
  get('SaveProof').onclick=()=>{
    const fontAdvice=currentFontAdvice();
    const report=fontAdvice?{...proof,fontAdvice}:proof;
    saveAs('figure-proof.json',new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    say('已导出本次检查数据，未记录图片、文件名或标题内容。');
  };
  get('Save').onclick=()=>run('正在打包图片…',async()=>{
    const slots=[];
    for(const {photo,...rest} of state.slots)
      slots.push({...rest,photo:photo?{name:photo.name,src:await asData(photo.file)}:null});
    // A previous release must not silently render a calibrated project unaligned.
    const plan={...state,slots},calibrated=slots.some(s=>s.axis);
    const format=calibrated?'OFC-collage-2':'OFC-collage-1';
    if(!calibrated)delete plan.axisMode;
    saveAs('collage.json',new Blob([JSON.stringify({format,plan})],{type:'application/json'}));
    say('已生成拼图方案。包含候选区及未裁剪原图，请妥善保存。');
  });
  get('Load').onclick=()=>get('LoadFile').click();
  get('OpenOrigin').onclick=()=>get('LoadFile').click();
  get('Refresh').onclick=()=>get('RefreshFile').click();
  get('ToPpt').onclick=()=>get('ExportJump').click();
  async function readProject(file){
    const invalid=()=>err('拼图方案无效，请打开由「保存拼图」生成的 collage.json。');
    if(file.size>48*1024**2)invalid();
    let data;
    try{data=JSON.parse(await file.text())}catch{invalid()}
    const s=data?.plan;
    const calibrated=data?.format==='OFC-collage-2';
    if((!calibrated&&data?.format!=='OFC-collage-1')||typeof s?.pattern!=='string'||s.pattern.length>100)invalid();
    if(calibrated?!['off','width','height','text'].includes(s.axisMode):s.axisMode!==undefined)invalid();
    const layout=Mosaic.plan(s);
    if(!layout.ok||!Object.keys(limits).every(k=>validN(k,s[k]))||
       !['light','dark','clear'].includes(s.theme)||!['lower','upper','number','none'].includes(s.labels)||
       ![96,150,300,600,1200].includes(s.dpi)||!Array.isArray(s.slots)||s.slots.length<layout.frames.length||s.slots.length>26)invalid();
    const next=initial();
    for(const key of Object.keys(next))if(key!=='slots'&&key!=='axisMode')next[key]=s[key];
    if(calibrated)next.axisMode=s.axisMode;
    next.slots=[];
    for(const slot of s.slots){
      if(!slot||!['contain','cover'].includes(slot.fit)||!validText(slot.caption)||
        ![slot.x,slot.y].every(v=>Number.isInteger(v)&&v>=0&&v<=100))invalid();
      let photo=null;
      if(slot.photo!==null){
        const {name,src}=slot.photo;
        if(typeof name!=='string'||name.length>160||typeof src!=='string'||!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(src))invalid();
        const raw=atob(src.slice(src.indexOf(',')+1)),bytes=new Uint8Array(raw.length);
        for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i);
        photo=await photoFrom(new File([bytes],name),pixels(next));
      }
      const entry={photo,caption:slot.caption,x:slot.x,y:slot.y,fit:slot.fit};
      if(slot.axis!==undefined){
        if(!calibrated||!FigureAxis.valid(slot.axis,photo))invalid();
        entry.axis={...slot.axis};
      }
      next.slots.push(entry);
      if(size(next)>maxBytes||pixels(next)>96000000)invalid();
    }
    if(calibrated&&!next.slots.some(s=>s.axis))invalid();
    return next;
  }
  // Match the host's short names. A page may have been reordered, so sequence
  // numbers cannot identify panels. Never inherit calibration across revisions.
  function refreshOrigin(incoming){
    const count=Mosaic.plan(state).frames.length;
    if(incoming.slots.length!==Mosaic.plan(incoming).frames.length)
      err('新取图工程含候选区，请使用 OriginPro 直接导出的工程。');
    function index(slots,source){
      const names=new Set(),entries=new Map();
      for(const item of slots){
        if(!item.photo){
          if(source)err('新取图工程有空位，请重新取图。');
          continue;
        }
        if(item.fit!=='contain')err('有图片处于裁剪模式。为保护可见范围，请先选择完整显示。');
        const {name,file}=item.photo;
        if(!/^[A-Za-z][A-Za-z0-9]{0,12}\.png$/.test(name)||file.type!=='image/png')
          err('请使用以 Origin 图窗短名命名的 PNG 图页。');
        const folded=name.toLowerCase();
        if(names.has(folded))err('图窗短名重复，无法确定要替换的图片。');
        names.add(folded);entries.set(name,item);
      }
      return entries;
    }
    const previous=index(state.slots.slice(0,count),false);
    if(!previous.size)err('请先打开原拼图，再选择新取图工程。');
    const fresh=index(incoming.slots,true);
    if(previous.size!==fresh.size||[...previous.keys()].some(name=>!fresh.has(name)))
      err('新旧图窗名不完全匹配，请核对可见图数量、短名和大小写。原拼图已保留。');
    edit(()=>{
      state.slots=state.slots.map((slot,i)=>{
        if(i>=count||!slot.photo)return slot;
        const {photo,axis}=fresh.get(slot.photo.name);
        const updated={...slot,photo};
        delete updated.axis;
        if(axis)updated.axis=axis;
        return updated;
      });
      state.axisMode='off';
    },'已按图名更新 '+fresh.size+' 张图，保留原版式和标题。旧标定已清除，请核对新图后再对齐。可撤销。');
  }
  for(const action of ['Load','Refresh']){
    get(action+'File').onchange=e=>{
      const file=e.target.files[0];e.target.value='';
      if(!file)return;
      run('正在核验拼图方案…',async()=>{
        const next=await readProject(file);
        if(action==='Refresh')refreshOrigin(next);
        else edit(()=>{state=next;selected=0},'已恢复拼图。');
      });
    };
  }

  // A single set of millimetre coordinates drives the preview, SVG and slide.
  const metrics=document.createElement('canvas').getContext('2d');
  const measurements=new Map();
  function textWidth(text,bold=false){
    const key=(bold?'b':'r')+text;
    let width=measurements.get(key);
    if(width===undefined){
      metrics.font=(bold?'bold ':'')+'100px Arial, sans-serif';
      width=metrics.measureText(text).width/100;
      if(measurements.size>=256)measurements.clear();
      measurements.set(key,width);
    }
    return width*state.pt*mm;
  }
  function scene(){return FigureScene.compose(state,textWidth)}
  function attrs({x,y,w,h}){
    return 'x="'+num(x)+'" y="'+num(y)+'" width="'+num(w)+'" height="'+num(h)+'"';
  }
  function drawScene(s,prepared) {
    const out=['<rect width="100%" height="100%" fill="'+s.bg+'"/>'];
    for(const [i,f] of s.frames.entries()){
      out.push('<g>');
      const baseline=f.y+state.pt*mm*1.07;
      const textStyle=' y="'+num(baseline)+'" fill="'+s.fg+'" font-family="Arial,sans-serif" font-size="'+num(state.pt*mm)+'"';
      if(f.tag)out.push('<text x="'+num(f.x)+'"'+textStyle+' font-weight="bold">'+f.tag+'</text>');
      if(f.slot.caption)out.push('<text x="'+num(f.x+f.offset)+'"'+textStyle+'>'+escape(f.slot.caption)+'</text>');
      out.push('<image '+attrs(f.box)+' preserveAspectRatio="none" xlink:href="'+prepared[i]+'"/></g>');
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+state.width+'mm" height="'+state.height+'mm" viewBox="0 0 '+state.width+' '+state.height+'">'+out.join('')+'</svg>';
  }
  // The source point size is only known by the user. Local scratch entries
  // move with their specific photo, never with a panel letter or filename.
  const sourcePoints=new WeakMap();
  const pointFor=i=>sourcePoints.get(rendered.frames[i].slot.photo);
  function currentFontAdvice(){
    return FigureProof.fontAdvice(proof,get('FontAnchor').value,get('FontTarget').value);
  }
  function updateProofRows(){
    if(!proof||!get('Proof').open)return;
    const anchor=get('FontAnchor');
    const measured=proof.panels.filter(p=>p.textMm!=null);
    const ids=measured.map(p=>p.id).join('');
    if(anchor.dataset.ids!==ids){
      const old=anchor.value;
      anchor.replaceChildren(...measured.map(p=>new Option('面板 '+p.id,p.id)));
      if(old&&ids.includes(old))anchor.value=old;
      anchor.dataset.ids=ids;
    }
    const advice=currentFontAdvice();
    for(const k of ['FontPanel','RatioColumn','PointColumn','SaveType'])get(k).hidden=!advice;
    get('AxisColumn').hidden=!proof.alignment;
    const entry=(p,i)=>{
      if(!advice)return '';
      if(!p.textMm)return '<td colspan="2">—</td>';
      const factor=advice.factors[p.id],pt=pointFor(i);
      return '<td>× '+factor.toFixed(3)+'</td><td><input type="number" step="any" min="0.1" max="999" placeholder="pt" '+
        'aria-label="面板 '+p.id+' 的原刻度字号" data-origin-pt="'+i+'" value="'+(pt??'')+'"> → <strong>'+
        (pt?(pt*factor).toFixed(2):'—')+'</strong></td>';
    };
    get('ProofRows').innerHTML=proof.panels.map((p,i)=>{
      const size=p.requiredPx;
      const visible=p.cropped?(p.visiblePercent>99.9?'>99.9%':p.visiblePercent.toFixed(1)+'%'):'100%';
      return '<tr><td><button data-index="'+i+'" aria-pressed="'+(i===selected)+'">'+p.id+'</button></td>'+
        (p.missing?'<td colspan="3">待填入</td>':'<td data-low="'+p.lowDpi+'">'+Math.floor(p.dpi)+(p.lowDpi?' · 偏低':'')+
         '</td><td>'+visible+'</td><td>'+size.w+' × '+size.h+'</td>')+
         (proof.alignment?'<td>'+axisSize(p)+'</td>':'')+
         entry(p,i)+'</tr>';
    }).join('');
  }
  get('ProofRows').oninput=e=>{
    const field=e.target;
    if(!field.hasAttribute('data-origin-pt'))return;
    const i=Number(field.dataset.originPt),photo=rendered.frames[i].slot.photo;
    const pt=field.validity.valid?field.valueAsNumber:NaN;
    if(Number.isFinite(pt))sourcePoints.set(photo,pt);
    else sourcePoints.delete(photo);
    const k=currentFontAdvice().factors[proof.panels[i].id];
    field.nextElementSibling.textContent=Number.isFinite(pt)?(pt*k).toFixed(2):'—';
  };
  get('SaveType').onclick=()=>{
    const advice=currentFontAdvice();
    if(!advice||!get('ProofRows').querySelectorAll('input').length)return;
    for(const field of get('ProofRows').querySelectorAll('input'))if(!field.reportValidity())return;
    const rows=[['面板','参照面板','调整目标','轴宽 mm','轴高 mm','实测字高 mm','字号倍率','原刻度 pt','建议刻度 pt']];
    for(const [i,p] of proof.panels.entries()){
      if(!p.textMm)continue;
      const k=advice.factors[p.id],pt=pointFor(i);
      rows.push([p.id,advice.reference,advice.target==='width'?'等宽':'等高',num(p.axisMm.w),
        num(p.axisMm.h),num(p.textMm),k.toFixed(6),pt??'',pt?(pt*k).toFixed(2):'']);
    }
    const csv=rows.map(row=>row.join(',')).join('\r\n');
    saveAs('figure-fonts.csv',new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    say('已导出字号调整表，仅包含已测量的面板。请回到源软件调整并复核。');
  };
  get('Proof').ontoggle=updateProofRows;
  get('FontAnchor').onchange=get('FontTarget').onchange=updateProofRows;
  get('FontHelp').onclick=()=>{
    get('Proof').open=true;
    updateProofRows();
    get('FontAnchor').focus({preventScroll:true});
    get('Proof').scrollIntoView({block:'center'});
  };
  get('ProofRows').onclick=e=>{
    const b=e.target.closest('button[data-index]');
    if(b)choose(Number(b.dataset.index),true);
  };
  function mark(i,active){
    if(i<0)return;
    const selector='[data-panel="'+i+'"]';
    for(const node of [view.querySelector(selector),get('Tray').querySelector(selector),
                       get('ProofRows').querySelector('[data-index="'+i+'"]')])
      if(node)node.setAttribute('aria-pressed',String(active));
  }
  function axisSize(p){
    if(!p?.axisMm)return '—';
    const a=p.axisMm;
    return a.w.toFixed(2)+' × '+a.h.toFixed(2)+(p.textMm!=null?' / '+p.textMm.toFixed(2):'');
  }
  function renderAlignment(s){
    const usable=s.frames.filter(f=>f.slot.photo&&f.slot.fit!=='cover').length;
    const a=proof.alignment;
    const stats=get('AxisStats');
    const toggle=get('AxisMode');
    toggle.value=state.axisMode;
    toggle.disabled=!a;
    get('AxisSetup').disabled=!usable;
    get('Guides').disabled=!a;
    get('FontHelp').hidden=proof.panels.filter(p=>p.textMm!=null).length<2;
    launch.textContent=state.slots.some(s=>s.photo||s.caption)?'返回图片拼图 →':'体验四图对齐 →';
    stats.classList.toggle('caution',!!(s.alignment.issues.length||
      (a?.active&&(a.deltaWidthMm>.1||a.deltaHeightMm>.1))));
    if(!a){
      stats.textContent=usable?'点击「标定轴框」批量定位轴线，确认后按左下角对齐。':
        proof.summary.placed?'铺满裁剪的图片会跳过标定。如需参与，请先改为完整显示。':'导入图片或试用「四图对齐示例」，比较图内坐标轴和刻度字高。';
      return;
    }
    const delta=x=>x.toFixed(2);
    const metrics=a.count>1?' · 宽差 '+delta(a.deltaWidthMm)+' / 高差 '+delta(a.deltaHeightMm)+
      (a.deltaTextMm==null?'':' / 字高差 '+delta(a.deltaTextMm))+' mm':' · 再标定一张图即可比较';
    const skipped=proof.summary.placed-a.count;
    stats.textContent=s.alignment.issues[0]||
      ((a.active?'对齐 ':'标定 ')+a.count+' 张'+(skipped?'，跳过 '+skipped+' 张':'')+metrics+
       (a.active&&(a.deltaWidthMm>.1||a.deltaHeightMm>.1)?'。保持原图比例，未统一的边仍有差异。':''));
  }
  function showSelection(){
    const item=current(), n=rendered.frames.length;
    mark(highlighted,false);mark(selected,true);highlighted=selected;
    for(const k of ['caption','fit','x','y'])get(upper(k)).value=item[k];
    get('Focus').hidden=item.fit!=='cover';
    get('Selected').textContent=selected<n?'面板 '+rendered.frames[selected].id:'候选位 '+(selected-n+1);
    get('Back').disabled=!selected;
    get('Next').disabled=selected===state.slots.length-1;
    get('Remove').disabled=!item.photo&&!item.caption;
    get('Replace').textContent=item.photo?'替换图片':'选择图片';
    const dpiHere=proof.panels[selected]?.dpi;
    get('AxisData').textContent=proof.panels[selected]?.axisMm?'轴框'+
      (proof.panels[selected].textMm?' / 字高':'')+'　'+axisSize(proof.panels[selected])+' mm':
      item.axis&&item.fit==='cover'?'铺满裁剪已暂停该图的标定。':'';
    get('ImageInfo').textContent=item.photo?item.photo.name+' · '+item.photo.w+' × '+item.photo.h+' px'+
      (dpiHere!=null?' · 约 '+Math.floor(dpiHere)+' DPI':''):'支持 PNG、JPEG、WebP 图片。';
  }
  function recommendations(){
    if(!rendered)return;
    WorkbenchTools.renderSuggestions(state,rendered.frames,textWidth,(pattern,active)=>{
      edit(()=>{
        const before=current(),spares=state.slots.slice(rendered.frames.length);
        state.pattern=pattern;
        state.slots=active.concat(spares);
        selected=Math.max(0,state.slots.indexOf(before));
      },'已应用推荐版式，保留图片顺序、标定和候选区。可撤销。');
    });
  }
  get('Suggest').ontoggle=recommendations;
  get('Priority').onchange=()=>{recommendations();review.invalidate()};
  const review=ReviewPanel.mount({
    saveAs,
    snapshot(){
      const slots=rendered.frames.map(f=>f.slot);
      let choices=[];
      if(slots.every(s=>s.photo&&s.fit==='contain')){
        try{choices=WorkbenchTools.rank(state,slots,textWidth).slice(0,3)}
        catch{/* A problem with the existing layout should still be reviewable. */}
      }
      return {choices,proof,pattern:state.pattern};
    },
    apply(pattern){
      edit(()=>{state.pattern=pattern},'已应用建议版式，未更换图片或改写标定。可撤销。');
    }
  });
  function render() {
    const s=scene(),n=s.frames.length;
    rendered=s;
    proof=FigureProof.inspect(state,s);
    review.invalidate();
    preview.render(s,state);
    renderAlignment(s);
    recommendations();
    for(const b of get('PickTemplates').children)b.setAttribute('aria-pressed',String(b.dataset.pattern===state.pattern));
    const pattern=Mosaic.templates.find(t=>t.pattern===state.pattern);
    get('Current').textContent=(pattern?.name||'自定义布局')+'　·　'+n+' 个面板';
    get('Arrange').disabled=!state.slots.some(s=>s.photo);
    get('Pattern').value=state.pattern;
    get('Count').textContent=state.width+' × '+state.height+' mm　已放入 '+(n-s.missing)+' / '+n+' 张';
    for(const k of [...Object.keys(limits),'dpi','theme','labels'])get(upper(k)).value=state[k];
    const sizeId=state.width+'x'+state.height;
    get('Size').value=[...get('Size').options].some(v=>v.value===sizeId)?sizeId:'';
    get('Undo').disabled=!undo.length;get('Redo').disabled=!redo.length;
    const tray=get('Tray');
    const keys=state.slots.map((slot,i)=>(s.frames[i]?.id||'-')+':'+(slot.photo?.url||''));
    const changed=keys.length!==trayKeys.length||keys.some((key,i)=>key!==trayKeys[i]);
    if(changed)tray.replaceChildren();
    trayKeys=keys;
    let spare=0;
    state.slots.forEach((slot,i)=>{
      if(i>=n)spare++;
      if(!changed)return;
      const button=document.createElement('button');
      button.dataset.panel=i;
      button.setAttribute('aria-pressed',String(i===selected));
      button.textContent=i<n?s.frames[i].id:'候选 '+spare+(slot.photo?'':' · 仅标题');
      if(i>=n)button.className='spare';
      if(slot.photo){
        const img=new Image();img.draggable=false;img.src=slot.photo.url;img.alt='';
        button.title=slot.photo.name;button.append(img);
      }
      button.draggable=true;
      button.ondragstart=e=>{dragging=i;e.dataTransfer.setData('text/plain',String(i))};
      button.ondragend=()=>{dragging=null;get('Drop').classList.remove('over')};
      button.onclick=()=>choose(i);
      tray.append(button);
    });
    const disabled=s.missing>0||s.issues.length>0;
    get('Hint').classList.toggle('problem',!!s.issues.length);
    const {cropped,lowDpi,placed}=proof.summary;
    get('Proof').classList.toggle('caution',lowDpi>0);
    get('ProofSummary').textContent=placed?
      (lowDpi?lowDpi+' 张低于 '+state.dpi+' DPI':'已放入的图片均达到 '+state.dpi+' DPI'):'等待图片';
    updateProofRows();
    showSelection();
    get('Hint').textContent=(s.issues[0]||(s.missing?'还需 '+s.missing+' 张图，可双击空位填入。':'版式已填满。'))+
      (spare?' 候选区 '+spare+' 项不会导出。':'')+(cropped?' '+cropped+' 张使用裁剪，请检查刻度和比例尺。':'');
    for(const k of ['Png','Copy','Svg','Pptx','Pdf','BookAdd'])get(k).disabled=disabled;
    get('Metrics').classList.remove('problem');
    try{
      const r=MosaicExport.dimensions(state.width,state.height,state.dpi);
      get('Metrics').textContent='PNG 尺寸 '+r.width+' × '+r.height+' px。提高输出 DPI 不会增加原图细节。';
    }catch(e){
      get('Pdf').disabled=get('Png').disabled=get('Copy').disabled=true;
      get('Metrics').textContent=e.message;get('Metrics').classList.add('problem');
    }
  }

  // Never embed hidden cropped pixels or EXIF metadata in shared documents.
  async function prepare(f) {
    const img=new Image();img.src=f.slot.photo.url;await img.decode();
    const c=document.createElement('canvas'), r=f.source;
    c.width=Math.max(1,Math.round(r.w));c.height=Math.max(1,Math.round(r.h));
    try{
      const ctx=c.getContext('2d');
      if(!ctx)err('图像内存不足，请使用较小图片。');
      ctx.drawImage(img,r.x,r.y,r.w,r.h,0,0,c.width,c.height);
      const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));
      if(!blob)err('图片处理失败，请降低源图片尺寸。');
      return await asData(blob);
    }finally{c.width=c.height=0}
  }
  async function output(kind){
    const s=scene();
    if(s.issues.length||s.missing)err('请先填满当前版式并解决排版提示。');
    const images=await rasters.prepare(s.frames,prepare,(done,total)=>{
      if(done===total||done%4===0)say('正在准备图片 '+done+' / '+total+'…');
    });
    if(kind==='Pptx'||kind==='Book'){
      const page=SlideBook.snapshot(state,s,images);
      return kind==='Book'?page:SlideBook.pptx([page]);
    }
    const svg=drawScene(s,images);
    if(kind==='Svg')return new Blob([svg],{type:'image/svg+xml;charset=utf-8'});
    if(kind==='Pdf')return MosaicExport.pdf(svg,state.width,state.height,state.dpi);
    return MosaicExport.png(svg,state.width,state.height,state.dpi);
  }
  for(const kind of ['Pptx','Png','Svg','Pdf','Copy']){
    get(kind).onclick=()=>run('正在本地生成文件…',async()=>{
      if(kind==='Copy'){
        if(!window.ClipboardItem||!navigator.clipboard?.write)err('当前浏览器不支持复制图片，请下载 PNG 后插入。');
        const image=output('Png');
        try{await navigator.clipboard.write([new ClipboardItem({'image/png':image})])}
        catch{await image;err('未获得剪贴板权限，请下载 PNG 后插入。')}
        say('已复制 PNG，可粘贴到 PowerPoint 或 Word。');return;
      }
      const blob=await output(kind);
      saveAs('Figure.'+kind.toLowerCase(),blob);
      say(kind==='Pptx'?'已生成 PowerPoint 文件，图片和文字可分别移动。':'已生成 '+kind.toUpperCase()+' 文件。');
    });
  }
  say('选择模板，导入 PNG、JPEG、WebP，或提取 PPTX、DOCX、XLSX 内的图片。');
  WorkbenchTools.mount({switchMode,busy:()=>busy,say});
  SlideBook.mount({capture:()=>output('Book'),run,say,saveAs});
  get('BookJump').onclick=()=>{
    const book=get('Book');
    book.open=true;
    book.scrollIntoView({block:'center'});
    book.querySelector('summary').focus({preventScroll:true});
  };
  switchMode(location.hash==='#collage');
})();
