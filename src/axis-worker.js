// One job at a time. Only the already downsampled buffer crosses the worker
// boundary. Browsers without Blob workers still run the same detector.
const AxisScan = (() => {
  'use strict';
  function start(){
    let worker, url, stopped=false, finish;
    const dispose=()=>{
      if(worker)worker.terminate();
      if(url)URL.revokeObjectURL(url);
      worker=null;url=null;
    };
    try{
      const body=document.getElementById('axisDetection').textContent;
      const handler='\nself.onmessage=e=>self.postMessage(FigureAxisDetect.find(e.data));';
      url=URL.createObjectURL(new Blob([body,handler],{type:'text/javascript'}));
      worker=new Worker(url,{name:'OFC axis detection'});
    }catch{dispose()}
    function stop(){
      stopped=true;
      dispose();
      if(finish)finish(null);
    }
    async function scan(ctx,w,h){
      if(stopped)return null;
      const sample=()=>ctx.getImageData(0,0,w,h);
      if(worker){
        const result=await new Promise(resolve=>{
          let timer;
          const done=value=>{
            if(!finish)return;
            finish=null;
            clearTimeout(timer);
            if(worker)worker.onmessage=worker.onmessageerror=worker.onerror=null;
            resolve(value);
          };
          finish=done;
          const fail=e=>{
            e?.preventDefault?.();
            dispose();
            done(undefined);
          };
          worker.onerror=worker.onmessageerror=fail;
          worker.onmessage=e=>done(e.data);
          timer=setTimeout(fail,8000);
          try{
            const image=sample();
            worker.postMessage(image,[image.data.buffer]);
          }catch{fail()}
        });
        if(result!==undefined)return result;
      }
      // A failed transfer may already have detached the old sample.
      await new Promise(resolve=>setTimeout(resolve,0));
      return stopped?null:FigureAxisDetect.find(sample());
    }
    return {scan,stop};
  }
  return Object.freeze({start});
})();
