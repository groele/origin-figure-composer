// No remote fetches or provider credentials in the browser. A response may
// rank existing choices. Only the user's final action edits the local plan.
const ReviewPanel=(()=>{
  'use strict';
  const el=key=>document.getElementById('mcReview'+key);
  function mount({snapshot,apply,saveAs}){
    let latest=null,active=null,submitted=false,sequence=0;
    const status=(text,problem=false)=>{
      el('Status').textContent=text;
      el('Status').classList.toggle('problem',problem);
    };
    function show(choice,priorities){
      const byCode=new Map(latest.packet.issues.map(i=>[i.code,i]));
      const list=el('List');
      list.replaceChildren();
      for(const code of priorities){
        const line=document.createElement('li');
        line.textContent=FigureReview.describe(byCode.get(code));
        list.append(line);
      }
      list.hidden=!priorities.length;
      const none=el('None');
      none.hidden=priorities.length>0;
      active=latest.packet.candidates.findIndex(item=>item.id===choice);
      const visible=active>=0;
      el('Choice').hidden=!visible;
      if(visible){
        const data=latest.packet.candidates[active];
        const layout=latest.choices[active].pattern;
        el('Layout').textContent=layout;
        el('Delta').textContent='图像占比 '+data.coverage.toFixed(1)+'% · 最低 '+Math.floor(data.minDpi)+' DPI';
        el('Use').textContent=layout===latest.pattern?'保留当前版式':'应用此版式';
      }
    }
    function prepare(){
      if(latest)return;
      const {proof,choices,pattern}=snapshot();
      const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
      const packet=FigureReview.create(proof,choices,requestId);
      latest={packet,choices,pattern};
      show(packet.candidates[0]?.id,packet.issues.map(issue=>issue.code));
      status('当前使用离线检查。模型只可排序已有问题、选择候选版式。');
    }
    function invalidate(){
      sequence++;latest=null;active=null;submitted=false;
      if(el('').open)prepare();
    }
    el('Jump').onclick=()=>{
      el('').open=true;
      el('').scrollIntoView({block:'center'});
      el('').querySelector('summary').focus({preventScroll:true});
    };
    el('').ontoggle=()=>{if(el('').open)prepare()};
    el('Use').onclick=()=>{
      if(!latest||active<0||active===null)return;
      const pattern=latest.choices[active].pattern;
      if(pattern===latest.pattern){status('当前版式已符合建议，无需更改。');return}
      apply(pattern);
    };
    el('Export').onclick=()=>{
      prepare();
      submitted=true;
      saveAs('review-request.json',new Blob([JSON.stringify(latest.packet,null,2)],{type:'application/json'}));
      status('已导出几何摘要。请保持本页和版面不变，运行工具包中的评审脚本后载入结果。');
    };
    el('Import').onclick=()=>el('File').click();
    el('File').onchange=async event=>{
      const input=event.target,file=input.files[0];
      input.value='';
      if(!file)return;
      const token=++sequence;
      try{
        if(!submitted||!latest)throw new Error('当前版面没有有效请求，请先导出评审摘要。');
        if(file.size>16384)throw new Error('评审文件过大。');
        const text=await file.text();
        if(sequence!==token)return;
        const response=FigureReview.check(latest.packet,JSON.parse(text));
        show(response.choice,response.priorities);
        const name={rules:'离线规则',openai:'OpenAI',local:'本地模型'}[response.provider];
        status('已核对 '+name+' 评审结果。仅更新建议，未自动改图。');
      }catch{
        if(sequence===token)status('评审结果无效或已过期。请按当前版面重新导出摘要并核对文件。',true);
      }
    };
    return {invalidate};
  }
  return Object.freeze({mount});
})();
