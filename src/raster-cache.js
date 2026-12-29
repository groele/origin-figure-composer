// Per-workbench, in-memory cache. Only the last rendered crop of a given photo
// can be reused. Collapsing to a single key per photo also bounds undo churn.
const RasterCache = (() => {
  'use strict';

  function create(maxChars=24*1024**2) {
    if(!Number.isSafeInteger(maxChars)||maxChars<1)throw new RangeError('Invalid cache budget');
    const entries=new Map();
    let used=0;
    function remove(photo) {
      const entry=entries.get(photo);
      if(entry){used-=entry.data.length;entries.delete(photo)}
    }
    function key(f) {
      const {x,y,w,h}=f.source;
      return [x,y,w,h].join('/');
    }
    function read(f) {
      const photo=f.slot.photo,entry=entries.get(photo);
      if(!entry||entry.crop!==key(f))return null;
      entries.delete(photo);entries.set(photo,entry);
      return entry.data;
    }
    function write(f,data) {
      const photo=f.slot.photo;
      remove(photo);
      if(data.length>maxChars)return;
      while(used+data.length>maxChars)remove(entries.keys().next().value);
      entries.set(photo,{crop:key(f),data});
      used+=data.length;
    }

    async function prepare(frames,encode,progress=()=>{}) {
      const result=new Array(frames.length),pending=[];
      let total=0,done=0,next=0,error=null;
      // Resolve hits before inserting any new entries to avoid eviction
      // cascades for layouts whose encoded photos exceed the cache budget.
      function accept(i,data) {
        total+=data.length;
        if(total>120*1024**2)throw new Error('图片展开后过大，请减少图片或降低输入分辨率。');
        result[i]=data;
        progress(++done,frames.length);
      }
      frames.forEach((f,i)=>{
        const data=read(f);
        if(data===null)pending.push(i);
        else accept(i,data);
      });
      async function worker() {
        while(!error&&next<pending.length){
          const i=pending[next++], f=frames[i];
          try {
            const data=await encode(f);
            if(error)return;
            accept(i,data);
            write(f,data);
          }catch(e){error=e}
        }
      }
      // Never run two large decoded source images and canvases concurrently.
      const dual=pending.length>1 && pending.every(i=>{
        const photo=frames[i].slot.photo;
        return photo.w*photo.h<=8000000;
      });
      await Promise.all(dual?[worker(),worker()]:[worker()]);
      if(error)throw error;
      return result;
    }
    return Object.freeze({prepare,remove});
  }
  return Object.freeze({create});
})();
if(typeof module!=='undefined' && module.exports)module.exports=RasterCache;
