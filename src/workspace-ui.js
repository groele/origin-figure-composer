// Inline paths keep the editor usable offline. Accessible names live in HTML.
(() => {
  'use strict';
  const shapes={
    stars:'M10 3l2.7 6.3L19 12l-6.3 2.7L10 21l-2.7-6.3L1 12l6.3-2.7z M19 2v6 M16 5h6',
    plot:'M3 3v18h18 M6 15l5-7 4 4 6-8',
    grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    map:'M4 3h6a3 3 0 0 1 3 3v15a4 4 0 0 0-3-2H3V3z M13 6q0-3 3-3h5v16h-5q-2 0-3 2',
    undo:'M9 5 3 11l6 6 M4 11h10a6 6 0 0 1 6 6v2',
    redo:'M15 5l6 6-6 6 M20 11H10a6 6 0 0 0-6 6v2',
    open:'M3 19V5h7l2 3h8v3 M3 19l3-8h16l-3 8H3Z',
    save:'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
    zoom:'M3 9V3h6 M15 3h6v6 M3 15v6h6 M15 21h6v-6',
    back:'M9 3v6H3 M21 9h-6V3 M3 15h6v6 M15 21v-6h6',
    wide:'M2 5h20v14H2z',tall:'M5 2h14v20H5z',
    image:'M3 4h18v16H3z M4 17l6-6 4 4 3-3 4 4 M15 8h.1',
    book:'M3 3h15v13H3z M7 20h14V7 M6 12l3-4 4 3',
    plus:'M12 4v16 M4 12h16',
    doc:'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h6',
    download:'M12 3v12 M6 9l6 6 6-6 M4 16v5h16v-5',
    frames:'M4 8V4h4 M16 4h4v4 M4 16v4h4 M16 20h4v-4 M8 8h8v8H8z',
    sliders:'M3 6h4m4 0h10M3 18h10m4 0h4 M7 4h4v4H7z M13 16h4v4h-4z'
  };
  function icon(target,name){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','ui-icon');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('viewBox','0 0 24 24');
    const path=document.createElementNS(svg.namespaceURI,'path');
    for(const [key,value] of Object.entries({d:shapes[name],fill:'none',stroke:'currentColor',
      'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round'}))path.setAttribute(key,value);
    svg.append(path);target.prepend(svg);
  }
  const controls={
    '#mcReviewJump':'stars','#tabOrigin':'plot','#tabCollage':'grid','#mapLaunch':'map',
    '#undo,#mcUndo':'undo','#redo,#mcRedo':'redo','#load,#mcLoad':'open','#save,#mcSave':'save',
    '#landscape':'wide','#portrait':'tall','#mcAxisDemo':'image','#mcAdd':'plus',
    '#mcOffice':'doc','#mcBookJump':'book','#mcNew':'plus','#mcExportJump':'download',
    '#mcAxisSetup':'frames','main>aside:first-child h2':'sliders','.mc-pane:first-child h2':'grid'
  };
  for(const [selector,name] of Object.entries(controls))
    for(const element of document.querySelectorAll(selector))icon(element,name);

  function focusMode(active){
    document.body.classList.toggle('focus-view',active);
    for(const control of document.querySelectorAll('.expand-view')){
      control.replaceChildren();
      icon(control,active?'back':'zoom');
      control.title=active?'退出专注预览 (Esc)':'专注预览';
      control.setAttribute('aria-pressed',String(active));
    }
  }
  focusMode(false);
  for(const control of document.querySelectorAll('.expand-view')){
    control.onclick=()=>focusMode(!document.body.classList.contains('focus-view'));
  }
  for(const id of ['tabOrigin','tabCollage','mapLaunch'])
    document.getElementById(id).addEventListener('click',()=>focusMode(false));
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&!e.isComposing)focusMode(false);
  });
})();
