'use strict';
const $=id=>document.getElementById(id), fmt=x=>Number(x.toFixed(4)), copy=x=>JSON.parse(JSON.stringify(x));
function label(i){return (i<26?'':label(Math.floor(i/26)-1))+String.fromCharCode(97+i%26)}
const sides={left:'左',right:'右',top:'上',bottom:'下'};
const fields={page:{width:'页面宽',height:'页面高',rows:'行数',cols:'列数'},edge:sides,gap:{gapX:'列间距',gapY:'行间距',safety:'安全距离'},lock:{lockW:'锁定宽度',lockH:'锁定高度'},out:sides};
const keys=Object.keys(Object.assign({},...Object.values(fields)));
function panel(i){return {id:'Graph'+(i+1),left:11,right:2,top:2,bottom:7}}
const fontDefaults={tickPt:8,titlePt:9,legendPt:8};
const validPoint=n=>Number.isInteger(n)&&n>=1&&n<=100;
function preset(n){return {fonts:{...fontDefaults},width:n===2?85:180,height:n===6?96:140,rows:2,cols:n/2,left:14,right:4,top:6,bottom:10,gapX:18,gapY:16,safety:3,auto:true,lockW:0,lockH:0,panels:Array.from({length:n},(_,i)=>panel(i))}}
let o=preset(6),index=2,undo=[],redo=[],result,grid,scheduled=0;
function message(m=''){$('alert').hidden=!m;$('alert').textContent=m}
function keep(a){a.push({o:copy(o),index});if(a.length>60)a.shift()}
function edit(fn){
 const before={o:copy(o),index};fn();
 if(JSON.stringify(before.o)!==JSON.stringify(o)){
  undo.push(before);if(undo.length>60)undo.shift();redo=[];
 }
 message();sync();
}
function rewind(a,b){if(a.length){keep(b);({o,index}=a.pop());message();sync()}}
$('undo').onclick=()=>rewind(undo,redo);$('redo').onclick=()=>rewind(redo,undo);
document.addEventListener('keydown',e=>{
 if(document.body.classList.contains('isCollage')||document.querySelector('dialog[open]'))return;
 if(e.isComposing||e.altKey||e.target.closest('input:not([type=checkbox]),textarea,select,[contenteditable]'))return;
 if(!e.ctrlKey&&!e.metaKey)return;
 const key=e.key.toLowerCase();
 if(key==='z'||key==='y'){
  e.preventDefault();
  if(key==='y'||e.shiftKey)rewind(redo,undo);else rewind(undo,redo);
 }
});
for (const [id,n] of [['six',6],['four',4],['two',2]]) $(id).onclick=()=>edit(()=>{o=preset(n);index=n===6?2:0});
const limits=k=>['rows','cols'].includes(k)?[1,8,1]:[['width','height'].includes(k)?1:0,1000,.1];
const valid=(k,n)=>{let [a,b,s]=limits(k);return Number.isFinite(n)&&n>=a&&n<=b&&(s===1?Number.isInteger(n):Number.isInteger(n*10))};
function resize(){const n=o.cols*o.rows;o.panels.length=Math.min(o.panels.length,n);while(o.panels.length<n){let i=o.panels.length;while(o.panels.some(p=>p.id.toLowerCase()===panel(i).id.toLowerCase()))i++;o.panels.push(panel(i))}index=Math.min(index,n-1)}
// Apply the complete grid shape in one edit. Reducing rows before adding
// columns in separate edits would silently discard part of a six-panel plan.
function setGridShape(rows,cols){
 const before=o.panels.length;
 edit(()=>{o.rows=rows;o.cols=cols;resize()});
 const change=o.panels.length-before;
 $('gridHint').textContent=change<0?'已移除末尾 '+(-change)+' 个面板，可撤销。':
  change>0?'已补充 '+change+' 个默认图名，请核对后导出。':'图名顺序和各图外伸量保持不变。';
}
for(let rows=1;rows<=4;rows++){
 for(let cols=1;cols<=4;cols++){
  $('gridPreset').add(new Option(rows+' × '+cols+'　'+(rows*cols)+' 张图',rows+'x'+cols));
 }
}
$('gridPreset').onchange=()=>setGridShape(...$('gridPreset').value.split('x').map(Number));
$('pagePreset').onchange=()=>edit(()=>{[o.width,o.height]=$('pagePreset').value.split('x').map(Number)});
for(const id of ['portrait','landscape']){
 $(id).onclick=()=>edit(()=>{[o.width,o.height]=[o.height,o.width]});
}
function syncQuickLayout(){
 for(const [id,value] of [['gridPreset',o.rows+'x'+o.cols],['pagePreset',o.width+'x'+o.height]]){
  const input=$(id);
  input.value=Array.from(input.options).some(opt=>opt.value===value)?value:'';
 }
 $('gridHint').textContent='';
 for(const id of ['portrait','landscape']){
  const active=id==='portrait'?o.height>o.width:o.width>o.height;
  $(id).setAttribute('aria-pressed',String(active));
  $(id).disabled=active||o.height===o.width;
  $(id).title=o.height===o.width?'正方形页面无需旋转':'互换页面宽高，保留行列与图名';
 }
}
function syncOutButton(){
 const source=o.panels[index];
 const different=o.panels.filter(p=>Object.keys(sides).some(k=>source[k]!==p[k])).length;
 $('applyOutAll').disabled=!different;
 $('extendStatus').textContent=different?'将从 ('+label(index)+') 复制四边外伸量，覆盖 '+different+' 个面板的设置。可撤销。':
  o.panels.length===1?'当前只有一个面板。':'全部面板的外伸量已一致。';
}
$('applyOutAll').onclick=()=>edit(()=>{
 const source=o.panels[index];
 for(const p of o.panels)for(const key of Object.keys(sides))p[key]=source[key];
});
function checkName(s){return typeof s==='string'&&/^[A-Za-z][A-Za-z0-9]{0,12}$/.test(s)}
// Stage pasted names separately. Invalid or partial lists never reach the plan.
function reviewBatch(){
 const box=$('batchNames'),text=box.value.trim(),names=text?text.split(/[\s,，]+/).filter(Boolean):[];
 const seen=new Map(),total=o.panels.length;
 let error='';
 for(let i=0;i<names.length;i++){
  const name=names[i],key=name.toLowerCase();
  if(!checkName(name)){error='第 '+(i+1)+' 项无效。请以英文字母开头，仅用 1～13 位字母或数字。';break}
  if(seen.has(key)){error='第 '+seen.get(key)+' 项与第 '+(i+1)+' 项重复，大小写不区分。';break}
  seen.set(key,i+1);
 }
 if(!error&&text&&names.length!==total)error='数量不符。请为每个位置提供一个短名。';
 const same=!error&&names.length===total&&names.every((s,i)=>s===o.panels[i].id);
 $('batchStatus').textContent=names.length+' / '+total+'　'+(error||(!text?'请粘贴图名，或填入当前短名后编辑。':same?'与当前顺序一致。':'尚未应用。可按 Ctrl / ⌘ + Enter 确认。'));
 $('batchStatus').className=error?'note err':'note';
 box.setAttribute('aria-invalid',String(!!error));
 $('batchApply').disabled=!!error||same||!text;
 return $('batchApply').disabled?null:names;
}
$('batchNames').oninput=reviewBatch;
$('batchReset').onclick=()=>{
 $('batchNames').value=o.panels.map(p=>p.id).join('\n');reviewBatch();
 $('batchNames').focus();$('batchNames').select();
};
$('batchApply').onclick=()=>{
 const names=reviewBatch();if(!names)return;
 edit(()=>o.panels.forEach((p,i)=>p.id=names[i]));
 $('batchStatus').textContent='已应用 '+names.length+' 个短名。保留各位置外伸量，可撤销。';
};
$('batchNames').onkeydown=e=>{
 if(!e.isComposing&&(e.ctrlKey||e.metaKey)&&e.key==='Enter'){
  e.preventDefault();$('batchApply').click();
 }
};
for(const key of Object.keys(fontDefaults)){
 const input=$(key);
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)input.blur()};
 input.onchange=()=>{
  const value=input.valueAsNumber;
  if(!validPoint(value)){message('字号需为 1 至 100 的整数，已恢复原值。');sync();return}
  edit(()=>o.fonts[key]=value);
 };
}
function validFile(d){
 if(!d||d.format!=='OFC-plan-1'||!d.plan)return false;
 const z=d.plan;
 if(z.fonts!==undefined&&(!z.fonts||!Object.keys(fontDefaults).every(k=>validPoint(z.fonts[k]))))return false;
 return keys.every(k=>valid(k,z[k]))&&typeof z.auto==='boolean'&&Array.isArray(z.panels)&&z.panels.length===z.rows*z.cols&&
 z.panels.every(p=>p&&checkName(p.id)&&Object.keys(sides).every(k=>valid(k,p[k])))&&new Set(z.panels.map(p=>p.id.toLowerCase())).size===z.panels.length;
}
for(const [g,items] of Object.entries(fields)){
 for(const [k,t] of Object.entries(items)){
  const l=document.createElement('label'),input=document.createElement('input'),[min,max,step]=limits(k);
  Object.assign(input,{id:g+k,type:'number',min,max,step});l.textContent=t;l.append(input);$(g).append(l);
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)input.blur()};
  input.onchange=()=>{const n=input.valueAsNumber;if(!valid(k,n)){message(t+'应在 '+min+' 至 '+max+' 之间，步长 '+step+'。已恢复原值。');sync();return}
   if(k==='rows'||k==='cols')setGridShape(k==='rows'?n:o.rows,k==='cols'?n:o.cols);
   else edit(()=>{(g==='out'?o.panels[index]:o)[k]=n})};
 }
}
$('name').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('name').blur()};
$('name').onchange=()=>{const name=$('name').value.trim();
 if(!checkName(name)||o.panels.some((p,i)=>i!==index&&p.id.toLowerCase()===name.toLowerCase())){message('短名须以英文字母开头，最多 13 位字母或数字，且不得重复。已恢复原值。');sync();return}
 edit(()=>o.panels[index].id=name)};
$('long').onclick=()=>edit(()=>o.panels[index].left=22);
$('auto').onchange=()=>edit(()=>o.auto=$('auto').checked);
$('bounds').onchange=()=>sync();
function select(i){
 if(!Number.isInteger(i)||i<0||i>=o.panels.length||i===index)return;
 const was=index;index=i;
 if(scheduled){sync();return}
 for(const k of Object.keys(sides))$('out'+k).value=o.panels[index][k];
 $('name').value=o.panels[i].id;$('selected').textContent='面板 ('+label(i)+')　/　'+o.panels.length;
 syncOutButton();
 $('prev').disabled=!i;$('next').disabled=i===o.panels.length-1;
 for(const j of [was,i]){
  const active=j===i, palette=previewPalette(result.ok,active);
  $('tbl').rows[j].classList.toggle('sel',active);
  $('tbl').rows[j].querySelector('button').setAttribute('aria-pressed',String(active));
  const el=$('svg').querySelector('[data-i="'+j+'"]');
  if(!el)continue;
  el.setAttribute('aria-pressed',String(active));
  el.setAttribute('color',palette.ink);
  const rect=el.querySelector('rect[stroke]');
  rect.setAttribute('stroke',palette.border);
  rect.setAttribute('stroke-width',palette.weight);
  rect.setAttribute('fill',palette.paper);
  const space=el.querySelector('rect[opacity]');
  if(space)space.setAttribute('opacity',palette.opacity);
 }
}
function move(d){if(!o.panels[index+d])return;edit(()=>{[o.panels[index],o.panels[index+d]]=[o.panels[index+d],o.panels[index]];index+=d})}
$('prev').onclick=()=>move(-1);$('next').onclick=()=>move(1);
function sync(){
 syncQuickLayout();syncOutButton();
 const bridgeOK=o.panels.length<=26 && o.width>=26 && o.height>=26;
 $('saveForOrigin').disabled=!bridgeOK;
 $('bridgeInfo').textContent=bridgeOK?'将按表格顺序提取 '+o.panels.length+' 张整页 PNG。方案仅含排版参数和图名。':
   '批量取图上限为 26 张，页面宽高均须至少 26 mm。请调整网格或页面。';
 for(const [g,items] of Object.entries(fields))for(const k of Object.keys(items))$(g+k).value=(g==='out'?o.panels[index]:o)[k];
 $('name').value=o.panels[index].id;$('selected').textContent='面板 ('+label(index)+')　/　'+o.panels.length;
 $('auto').checked=o.auto;$('prev').disabled=!index;$('next').disabled=index===o.panels.length-1;
 $('undo').disabled=!undo.length;$('redo').disabled=!redo.length;
 reviewBatch();
 result=planGrid(o);prepareExport();
 if(!scheduled)scheduled=requestAnimationFrame(()=>{scheduled=0;draw()});
}
function prepareExport(){
 const r=result,a=r.frames[0],b=r.frames.at(-1);
 let msg='';
 grid=null;
 if(!r.ok)msg='请先解决布局冲突。';
 else if(r.frames.length<2||r.frames.length>24)msg='原生验证脚本限 2～24 张图。';
 else if([r.gapsX,r.gapsY].some(arr=>arr.some(x=>Math.abs(x-arr[0])>1e-8)))msg='原生验证需要统一间距。请先转换为等间距并复核。';
 else{
  const g={version:1,graphs:o.panels.map(p=>p.id),width:o.width,height:o.height,rows:o.rows,cols:o.cols,left:a.x,right:o.width-b.x-b.w,top:a.y,bottom:o.height-b.y-b.h,gapX:r.gapsX[0]??0,gapY:r.gapsY[0]??0};
  for(const k of ['width','height','left','right','top','bottom','gapX','gapY']){
   if(Math.abs(g[k]-Math.round(g[k]))>1e-7||g[k]>999.0000001&&!['width','height'].includes(k)){msg='原生验证要求页面、实际边距和间距为整数毫米，边距与间距最多 999。';break}
   g[k]=Math.round(g[k])
  }
  if(!msg)grid=g;
 }
 for(const key of Object.keys(fontDefaults))$(key).value=o.fonts[key];
 $('command').textContent=grid?'ofc_merge_fonts '+[o.fonts.tickPt,o.fonts.titlePt,o.fonts.legendPt].join(' ')+';':'请先解决原生验证区的提示。';
 $('help').textContent=msg||'请核对图窗顺序和短名，再在副本中验证。';
 $('source').disabled=$('native').disabled=!grid;$('csv').disabled=!r.ok;
}
$('uniform').onclick=()=>{
 const trial=copy(o),estimate=planGrid({...o,auto:true});
 trial.auto=true;trial.gapX=fmt(Math.max(o.gapX,...estimate.gapsX));trial.gapY=fmt(Math.max(o.gapY,...estimate.gapsY));
 const test=planGrid(trial);if(trial.gapX>1000||trial.gapY>1000){message('所需间距超出限制。');return}if(!test.ok){message('等间距方案不可行。'+test.errors.join(' '));return}
 edit(()=>o=trial);message('已取各方向最大间距并重新计算。请核对所有框。可撤销。')
};
// Schematic functions only. Keep curves associated with the short name when
// panels move. None of this preview data is passed to the layout or exports.
function previewPalette(ok,active){
 const ink=!ok?'#c03935':active?'#245bda':'#2d5085';
 return {ink,border:active||!ok?ink:'#859bb7',paper:!active?'white':ok?'#f8fbff':'#fff9f8',
  weight:active?1.8:1,opacity:active?.13:ok?.055:.08};
}
const bell=(t,c,w)=>Math.exp(-(((t-c)/w)**2));
const simulated=[
 t=>.85-.54*bell(t,.39,.115)-.20*bell(t,.71,.085),
 t=>.86-.55*(1-Math.exp(-3.7*t)),
 t=>.59-.32*Math.exp(-1.65*t)*Math.sin(5.6*Math.PI*t),
 t=>.86-.58*Math.exp(-3.6*t),
 t=>.84-.49/(1+Math.exp(-12*(t-.49))),
 t=>.84-.14*bell(t,.23,.075)-.44*bell(t,.57,.165)-.22*bell(t,.76,.085)
];
const previewCurves=new Map();
let curveFrame='';
function curve(id,w,h){
 const key=w+','+h;
 if(key!==curveFrame){previewCurves.clear();curveFrame=key}
 const suffix=id.match(/\d+$/);
 const seed=suffix?Number(suffix[0])-1:Array.from(id).reduce((a,c)=>a+c.charCodeAt(0),0);
 const type=(seed+simulated.length)%simulated.length;
 if(!previewCurves.has(type)){
  const pts=[];
  for(let k=0;k<=112;k++){
   const t=k/112;
   pts.push(fmt(t*w)+','+fmt(simulated[type](t)*h));
  }
  previewCurves.set(type,pts.join(' '));
 }
 return previewCurves.get(type);
}
function previewAxes(w,h,compact){
 const grid=[],ticks=[],s=Math.min(w,h)*.026,n=compact?2:4;
 for(let k=1;k<n;k++){
  const x=fmt(w*k/n),y=fmt(h*k/n);
  grid.push('M'+x+' 0V'+h+'M0 '+y+'H'+w);
  ticks.push('M'+x+' '+h+'v-'+s+'M0 '+y+'h'+s);
 }
 return '<path d="'+grid.join('')+'" stroke="#e2eaf5" stroke-width=".8" vector-effect="non-scaling-stroke"/>'+
        '<path d="'+ticks.join('')+'" stroke="#8298b3" stroke-width="1" vector-effect="non-scaling-stroke"/>';
}
function draw(){
 const r=result,v=$('svg'),frames=r.frames;
 v.setAttribute('viewBox','0 0 '+o.width+' '+o.height);
 $('title').textContent=o.rows+' × '+o.cols+'　布局预览 · '+o.width+' × '+o.height+' mm';
 $('stats').textContent=frames.length?'轴框 '+fmt(r.w)+' × '+fmt(r.h)+' mm　列间距 '+(r.gapsX.map(fmt).join(' / ')||'—')+'　行间距 '+(r.gapsY.map(fmt).join(' / ')||'—'):'无可用布局';
 $('msg').className=r.ok?'':'err';$('msg').textContent=r.ok?'已核对 '+frames.length+' 个面板的几何尺寸。请在 Origin 复核文字和数据引用。':r.errors.join('\n');
 const prev=undo.length?planGrid(undo.at(-1).o):null;
 $('diff').textContent=prev?.ok&&r.ok?'与上次设置相比，轴框宽度变化 '+fmt(r.w-prev.w)+' mm，高度变化 '+fmt(r.h-prev.h)+' mm。':'坐标原点为页面左上角。表格显示毫米，CSV 保留计算精度。';
 const html=[],table=[];
 for(let i=0;i<o.panels.length;i++){
  const f=frames[i],id=o.panels[i].id;
  const cells=f?[f.x,f.y,f.w,f.h].map(n=>'<td>'+fmt(n)+'</td>').join(''):'<td colspan="4">暂无可用坐标</td>';
  table.push('<tr class="'+(i===index?'sel':'')+'"><td><button data-i="'+i+'" aria-pressed="'+(i===index)+'">('+label(i)+') '+id+'</button></td>'+cells+'</tr>');
 }
 const page=Math.max(o.width,o.height),compact=Math.min(r.w,r.h)<page*.092;
 const axes=frames.length?previewAxes(r.w,r.h,compact):'';
 frames.forEach(({x,y,w,h,id},i)=>{
  const p=o.panels[i],palette=previewPalette(r.ok,i===index),tag='('+label(i)+')';
  const name=compact?tag:tag+' '+id;
  const fs=Math.min(page*.022,h*(compact?.14:.105),w*(compact?.16:.078),w*.88/name.length);
  html.push('<g tabindex="0" role="button" aria-pressed="'+(i===index)+'" aria-label="选择 '+id+'" data-i="'+i+'" color="'+palette.ink+'" transform="translate('+x+' '+y+')"><title>'+id+' · 示意曲线</title>');
  if($('bounds').checked)html.push('<rect x="'+(-p.left)+'" y="'+(-p.top)+'" width="'+(w+p.left+p.right)+'" height="'+(h+p.top+p.bottom)+'" fill="currentColor" opacity="'+palette.opacity+'"/>');
  html.push('<rect width="'+w+'" height="'+h+'" fill="'+palette.paper+'" stroke="'+palette.border+'" stroke-width="'+palette.weight+'" vector-effect="non-scaling-stroke"/>',axes);
  html.push('<text x="'+w*.055+'" y="'+fs*1.48+'" font-size="'+fs+'" font-weight="600" fill="currentColor" stroke="white" stroke-width="'+fs*.2+'" paint-order="stroke">'+name+'</text>');
  html.push('<polyline points="'+curve(id,w,h)+'" stroke="currentColor" stroke-width="'+(compact?1.3:1.9)+'" stroke-linejoin="round" fill="none" vector-effect="non-scaling-stroke"/></g>');
 });
 v.innerHTML=html.join('');
 $('tbl').innerHTML=table.join('')||'<tr><td colspan="5">请调整页面或锁定值</td></tr>';
}
for(const el of [$('svg'),$('tbl')])el.onclick=e=>{const a=e.target.closest('[data-i]');if(a)select(+a.dataset.i)};
$('svg').onkeydown=e=>{
 if(!e.target.dataset.i||e.altKey||e.ctrlKey||e.metaKey)return;
 const i=+e.target.dataset.i,delta={Enter:0,' ':0,ArrowRight:1,ArrowLeft:-1,ArrowUp:-o.cols,ArrowDown:o.cols}[e.key];
 if(!Number.isInteger(delta))return;
 e.preventDefault();
 if((e.key==='ArrowLeft'&&i%o.cols===0)||(e.key==='ArrowRight'&&i%o.cols===o.cols-1))return;
 if(i+delta<0||i+delta>=o.panels.length)return;
 select(i+delta);$('svg').querySelector('[data-i="'+index+'"]')?.focus();
};
function download(name,value,csv=false){
 const blob=new Blob([csv?value:JSON.stringify(value,null,2)],{type:/\.(c|py)$/.test(name)?'text/plain':csv?'text/csv;charset=utf-8':'application/json'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
$('saveForOrigin').onclick=$('save').onclick=()=>download('layout.json',{format:'OFC-plan-1',plan:o});
$('bridgeScript').onclick=()=>download('origin_bridge.py',ORIGIN_BRIDGE,true);
$('native').onclick=()=>{if(grid)download('grid.json',grid)};
$('csv').onclick=()=>{if(result.ok)download('frames.csv','panel,graph,x_mm,y_mm,width_mm,height_mm\r\n'+result.frames.map(({id,x,y,w,h},i)=>[label(i),id,x,y,w,h].join(',')).join('\r\n'),true)};
$('load').onclick=()=>$('file').click();
$('file').onchange=async()=>{
 const f=$('file').files[0];$('file').value='';if(!f)return;
 try{if(f.size>100000)throw Error();let data=JSON.parse(await f.text());if(!validFile(data))throw Error();
 const z=data.plan,next=Object.fromEntries(keys.map(k=>[k,z[k]]));next.auto=z.auto;
 next.fonts=Object.fromEntries(Object.keys(fontDefaults).map(k=>[k,(z.fonts||fontDefaults)[k]]));next.panels=z.panels.map(({id,left,right,top,bottom})=>({id,left,right,top,bottom}));
 edit(()=>{o=next;index=0});
 }catch{message('文件无效，当前方案保持不变。请打开“保存方案”生成的 layout.json。')}
};
sync();
function makeSource(g){
 const {rows,cols,graphs,left,right,top,bottom,width,height,gapX,gapY}=g;
 if(!graphs.every(checkName)||graphs.length!==rows*cols||!Object.values(g).filter(x=>x!==graphs).every(Number.isInteger)) throw Error('Invalid grid');
 const n=x=>Number.isInteger(x)?x.toFixed(1):String(x);
 const defs={COUNT:graphs.length,COLS:cols,LEFT:left,TOP:top,GX:gapX,GY:gapY,W:n((width-left-right-(cols-1)*gapX)/cols),H:n((height-top-bottom-(rows-1)*gapY)/rows)};
 const lines=Object.entries(defs).map(([k,v])=>'#define OFC_'+k+' '+v);
 lines.push('static string ofc_input_name(int index)','{');
 graphs.forEach((name,i)=>lines.push('    if (index == '+i+') return "'+name+'";'));
 lines.push('    return "";','}','static string ofc_command()','{','    string cmd = "merge_graph option:=specified graphs:=";');
 const q=String.fromCharCode(92,34);
 graphs.forEach((name,i)=>lines.push('    cmd += "'+(i?'+char(10)$+':'')+q+name+q+'";'));
 const opts=['keep:=1 row:='+rows+' col:='+cols+' dir:=horz arrange:=1','aspectratio:=0 groupgraph:=0 linkarrange:=0',
 'portrait:='+(width>=height?'landscape':'portrait')+' unit:=mm width:='+width+' height:='+height,
 'spaceunit:=mm xgap:='+gapX+' ygap:='+gapY,
 'leftmg:='+left+' rightmg:='+right+' topmg:='+top+' bottommg:='+bottom,
 'scalemode:=fixed fixfactor:=1 ogp:=[<new>];'];
 opts.forEach(opt=>lines.push('    cmd += " '+opt+'";'));
 lines.push('    return cmd;','}');
 return C_TEMPLATE.replace('/*GRID_VALUES*/',()=>lines.join('\n'));
}
$('source').onclick=()=>{if(grid)download('MyFigureGrid.c',makeSource(grid),true)};
