// A book contains only finished, visible pages. No original filenames,
// source images, unplaced panels, measurements or editor history cross over.
const SlideBook = (() => {
  'use strict';
  const HEADER = 'data:image/png;base64,';
  const MiB = 1024 ** 2;
  const FORMAT = 'OFC-book-1';
  const MAX_PAGES = 40, MAX_PANELS = 160, MAX_CHARS = 64 * MiB;
  const maxFile = MAX_CHARS + MiB;

  function check(ok, message = '组稿格式或页面数据无效。请使用「保存组稿」生成的 JSON。') {
    if (!ok) throw new Error(message);
  }
  function snapshot({width, height, pt}, scene, images) {
    check(!scene.missing && !scene.issues.length && scene.frames.length === images.length,
          '加入队列前请填满当前页面并解决排版提示。');
    const {bg, fg, line} = scene;
    const frames = scene.frames.map(({id, tag, slot, box, x, y, w, h, offset}, i) =>
      Object.freeze({id, tag, caption:slot.caption, x, y, w, h, offset,
        box:Object.freeze({x:box.x, y:box.y, w:box.w, h:box.h}), src:images[i]}));
    return Object.freeze({width, height, pt, bg, fg, line, frames:Object.freeze(frames)});
  }

  function checkSize(ref, page) {
    check(ref.width === page.width && ref.height === page.height,
      '组稿页面为 ' + ref.width + ' × ' + ref.height + ' mm。请先将新页面调到相同尺寸，或另建组稿。');
  }

  // Single and multiple slide exports deliberately use exactly the same
  // geometry and text options. Page names are private notes for sorting.
  async function pptx(pages) {
    check(typeof PptxGenJS === 'function', '演示文稿组件加载失败，请使用完整版本。');
    check(pages.length, '请先加入一页。');
    const deck = new PptxGenJS();
    deck.author = 'Origin Figure Composer';
    deck.title = 'Figure';
    deck.company = '';
    deck.defineLayout({name:'FIGURE', width:pages[0].width/25.4, height:pages[0].height/25.4});
    deck.layout = 'FIGURE';
    for (const page of pages) {
      checkSize(pages[0], page);
      const slide = deck.addSlide();
      slide.background = {color:page.bg === 'transparent' ? 'FFFFFF' : page.bg.slice(1)};
      for (const f of page.frames) {
        const b = f.box;
        slide.addImage({data:f.src, x:b.x/25.4, y:b.y/25.4, w:b.w/25.4, h:b.h/25.4,
          altText:'Panel '+f.id, objectName:'Panel '+f.id});
        const opts = {fontFace:'Arial', fontSize:page.pt, color:page.fg.slice(1), margin:0,
          align:'left', valign:'middle', wrap:false, paraSpaceAfter:0, paraSpaceBefore:0,
          y:f.y/25.4, h:page.line/25.4};
        if (f.tag) slide.addText(f.tag, {...opts, bold:true, x:f.x/25.4, w:f.offset/25.4, objectName:'Label '+f.id});
        if (f.caption) slide.addText(f.caption, {...opts, x:(f.x+f.offset)/25.4,
          w:(f.w-f.offset)/25.4, objectName:'Caption '+f.id});
      }
    }
    return deck.write({outputType:'blob', compression:true});
  }

  // Bound the work required to reopen highly compressed images. The first
  // 24 bytes of a canvas PNG include both dimensions, before any pixel data.
  const imageSizes = new WeakMap();
  function pagePixels(page) {
    if (imageSizes.has(page)) return imageSizes.get(page);
    let total = 0;
    for (const {src} of page.frames) {
      const head = src.slice(HEADER.length,HEADER.length+32);
      check(/^[A-Za-z0-9+/]{32}$/.test(head));
      const bytes = Uint8Array.from(atob(head), c => c.charCodeAt(0));
      const data = new DataView(bytes.buffer);
      check(data.getUint32(0) === 0x89504e47 && data.getUint32(12) === 0x49484452);
      const w = data.getUint32(16), h = data.getUint32(20);
      check(w && h && w <= 16384 && h <= 16384 && w*h <= 32000000);
      total += w*h;
    }
    check(total <= 96000000, '单页图片超过 9600 万像素，请降低源图片分辨率。');
    if (Object.isFrozen(page)) imageSizes.set(page, total);
    return total;
  }
  function usage(items) {
    check(items.length <= MAX_PAGES, '每份组稿最多 40 页，请分册。');
    let panels = 0, chars = 0;
    for (const {page} of items) {
      checkSize(items[0].page, page);
      panels += page.frames.length;
      for (const f of page.frames) chars += f.src.length;
    }
    check(panels <= MAX_PANELS, '每份组稿最多 160 张图片，请减少页数或分册。');
    check(chars <= MAX_CHARS, '组稿图片编码超过 64 MiB，请分册或降低原图分辨率。');
    const pixels = items.reduce((n,item) => n+pagePixels(item.page), 0);
    check(pixels <= 384000000, '组稿总量超过 3.84 亿像素，请分册或降低原图分辨率。');
    return {panels, chars};
  }
  function keys(value, fields) {
    check(value && typeof value === 'object' && !Array.isArray(value) &&
          Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k)));
  }
  const validText = s => typeof s === 'string' && s.length <= 60 &&
    !/[\x00-\x1f\ud800-\udfff\ufffe\uffff]/u.test(s);
  const eps = 1e-8;
  function within(r, area) {
    return [r.x,r.y,r.w,r.h].every(Number.isFinite) && r.w >= 0.0005 && r.h >= 0.0005 &&
           r.x >= area.x-eps && r.y >= area.y-eps &&
           r.x+r.w <= area.x+area.w+eps && r.y+r.h <= area.y+area.h+eps;
  }
  function checkPage(p) {
    keys(p, ['width','height','pt','bg','fg','line','frames']);
    check([p.width, p.height].every(n => Number.isFinite(n) && n >= 26 && n <= 1000));
    check(Number.isInteger(p.pt) && p.pt >= 5 && p.pt <= 60 &&
      Number.isFinite(p.line) && Math.abs(p.line - p.pt*25.4/72*1.55) < eps);
    check((p.bg === '#162e3a' && p.fg === '#ffffff') ||
      (['#ffffff','transparent'].includes(p.bg) && p.fg === '#192d39'));
    check(Array.isArray(p.frames) && p.frames.length >= 1 && p.frames.length <= 26);
    const seen = [];
    for (const f of p.frames) {
      keys(f, ['id','tag','caption','x','y','w','h','offset','box','src']);
      keys(f.box, ['x','y','w','h']);
      check(typeof f.id === 'string' && /^[A-Z]$/.test(f.id) && validText(f.caption) &&
        typeof f.tag === 'string' && /^(?:[A-Z]|\([a-z]\)|[1-9]|1\d|2[0-6])?$/.test(f.tag));
      check(within(f, {x:0, y:0, w:p.width, h:p.height}) && within(f.box, f));
      check(Number.isFinite(f.offset) && (f.tag ? f.offset > 0 : f.offset === 0) &&
            f.offset <= f.w && (!f.caption || f.offset < f.w) &&
            (!(f.tag || f.caption) || f.box.y >= f.y + p.line - eps));
      check(typeof f.src === 'string' && f.src.startsWith(HEADER) && f.src.length > HEADER.length);
      for (const a of seen) {
        check(f.id !== a.id && (f.x+f.w <= a.x+eps || a.x+a.w <= f.x+eps ||
                                f.y+f.h <= a.y+eps || a.y+a.h <= f.y+eps));
      }
      seen.push(f);
    }
  }

  // Check the entire manifest before any potentially expensive PNG decode.
  function parse(text) {
    let data;
    try { data = JSON.parse(text); }
    catch { throw new Error('组稿 JSON 损坏或不完整。'); }
    keys(data, ['format','items']);
    check(data.format === FORMAT && Array.isArray(data.items) &&
          data.items.length >= 1 && data.items.length <= MAX_PAGES);
    for (const item of data.items) {
      keys(item, ['name','page']);
      check(validText(item.name));
      checkPage(item.page);
    }
    usage(data.items);
    return data.items;
  }

  const imageHeader = typeof module !== 'undefined' && module.exports
    ? require('./image-header.js') : ImageHeader;
  const crcTable = Uint32Array.from({length:256}, (_, i) => {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    return c;
  });
  function checkPng(uri) {
    const encoded = uri.slice(HEADER.length);
    check(uri.startsWith(HEADER) && encoded.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded));
    const raw = atob(encoded);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
    const info = imageHeader.check(bytes);
    check(info.type === 'image/png');
    const v = new DataView(bytes.buffer);
    // Accept canvas PNGs only. Do not forward EXIF, text or bytes after IEND.
    const allowed = new Set(['IHDR','IDAT','IEND','PLTE','tRNS','sRGB','pHYs','cHRM','gAMA']);
    for (let i=8; i < bytes.length;) {
      const len = v.getUint32(i), tag = raw.slice(i+4, i+8);
      const end = i+8+len;
      check(allowed.has(tag) && end+4 <= bytes.length);
      let crc = 0xffffffff;
      for (let j=i+4; j<end; j++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[j]) & 255];
      check(v.getUint32(end) === (~crc >>> 0));
      i = end+4;
      if (tag === 'IEND') check(i === bytes.length);
    }
    return {bytes, info};
  }

  async function restore(file, current, report) {
    check(file && file.size <= maxFile, '组稿文件过大，请使用 65 MiB 以内的组稿。');
    const items = parse(await file.text());
    usage(current.concat(items));
    for (const [i, {page}] of items.entries()) {
      report('正在检查第 '+(i+1)+' / '+items.length+' 页…');
      for (const f of page.frames) {
        try {
          const {bytes, info} = checkPng(f.src);
          // Each prepared crop is rounded to the nearest whole pixel. A
          // one-pixel edge can also be the result of clamping a tiny crop.
          const {width:w, height:h} = info;
          check((w === 1 || (w-0.5)*f.box.h <= (h+0.5)*f.box.w + eps) &&
                (h === 1 || (h-0.5)*f.box.w <= (w+0.5)*f.box.h + eps));
          const image = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
          try { check(image.width === info.width && image.height === info.height); }
          finally { image.close(); }
        } catch {
          throw new Error('组稿第 '+(i+1)+' 页面板 '+f.id+' 图片损坏、比例不匹配或格式不受支持。');
        }
        Object.freeze(f.box);
        Object.freeze(f);
      }
      Object.freeze(page.frames);
      Object.freeze(page);
    }
    return items;
  }

  function preview(target, page) {
    target.replaceChildren();
    target.hidden = !page;
    if (!page) return;
    function element(tag, attrs, text) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k, v);
      if (text) node.textContent = text;
      return node;
    }
    const svg = element('svg', {viewBox:'0 0 '+page.width+' '+page.height,
      role:'img', 'aria-label':'所选页面预览'});
    svg.append(element('rect', {width:page.width, height:page.height,
      fill:page.bg==='transparent'?'#ffffff':page.bg}));
    for (const f of page.frames) {
      const b = f.box;
      svg.append(element('image', {x:b.x, y:b.y, width:b.w, height:b.h, href:f.src, preserveAspectRatio:'none'}));
      const style = {y:f.y+page.line*0.72, 'font-size':page.pt*25.4/72, 'font-family':'Arial,sans-serif', fill:page.fg};
      if (f.tag) svg.append(element('text', {...style, x:f.x, 'font-weight':'bold'}, f.tag));
      if (f.caption) svg.append(element('text', {...style, x:f.x+f.offset}, f.caption));
    }
    target.append(svg);
  }

  function mount({capture, run, say, saveAs}) {
    const el = id => document.getElementById('mcBook'+id);
    let items = [], previous = null, selected = -1;
    function status(text, problem=false) {
      el('Message').textContent = text;
      el('Message').classList.toggle('problem', problem);
      say(text, problem);
    }
    function perform(message, fn) {
      return run(message, async () => {
        status(message);
        try { await fn(); }
        catch (error) { status(error.message || '处理组稿失败，请检查文件或缩小组稿。', true); }
      });
    }
    function commit(next, message, focus=-1) {
      usage(next);
      previous = items;
      items = next;
      render(focus);
      status(message);
    }
    function move(i, j) {
      const next = items.slice();
      [next[i],next[j]] = [next[j],next[i]];
      commit(next, '已移动到第 '+(j+1)+' 页。', j);
    }
    function render(focus=-1) {
      const list = el('List'), page = items[0]?.page;
      const {panels, chars} = usage(items);
      el('Count').textContent = items.length ? items.length+' 页 · '+panels+' 图 · '+
        page.width+' × '+page.height+' mm · '+(chars/MiB).toFixed(1)+' / 64 MiB' : '未加入页面';
      for (const name of ['Save','Pptx','Clear']) el(name).disabled = !items.length;
      el('Undo').disabled = previous === null;
      selected = -1;
      preview(el('Preview'), null);
      list.replaceChildren();
      for (let [i, item] of items.entries()) {
        const row = document.createElement('li');
        const no = '第 '+(i+1)+' 页';
        const info = document.createElement('span');
        info.textContent = (i+1)+' · '+item.page.frames.length+' 图';
        const name = document.createElement('input');
        name.type = 'text';
        name.maxLength = 60;
        name.value = item.name;
        name.placeholder = '页名（选填）';
        name.setAttribute('aria-label', no+'页名');
        name.onchange = () => {
          if (name.value === item.name) return;
          if (!validText(name.value)) {
            name.value = item.name;
            status('页名不能包含控制字符，长度上限 60。', true);
            return;
          }
          previous = items;
          item = {page:item.page, name:name.value};
          items = items.slice();
          items[i] = item;
          el('Undo').disabled = false;
          status('页名已更新，仅保存在组稿文件中。');
        };
        row.append(info, name);
        function button(text, action, disabled=false) {
          const node = document.createElement('button');
          node.textContent = text;
          node.setAttribute('aria-label', no+' '+text);
          node.disabled = disabled;
          node.onclick = action;
          row.append(node);
          return node;
        }
        const show = button('预览', () => {
          selected = selected === i ? -1 : i;
          for (const [k, node] of Array.from(list.querySelectorAll('[aria-pressed]')).entries())
            node.setAttribute('aria-pressed', String(k === selected));
          preview(el('Preview'), items[selected]?.page);
          if (selected !== -1) el('Preview').scrollIntoView({block:'nearest'});
        });
        show.setAttribute('aria-pressed','false');
        button('上移', () => move(i,i-1), i === 0);
        button('下移', () => move(i,i+1), i === items.length-1);
        button('移除', () => commit(items.filter((_,j)=>j!==i), '已移除'+no+'，可撤销。', i));
        list.append(row);
      }
      if (focus >= 0) list.children[Math.min(focus,items.length-1)]?.scrollIntoView({block:'nearest'});
    }
    el('Add').onclick = () => perform('正在准备当前页…', async () => {
      check(items.length < MAX_PAGES, '每份组稿最多 40 页，请分册。');
      const page = await capture();
      checkPage(page);
      commit([...items, {name:'', page}], '已加入第 '+(items.length+1)+' 页。可打开下一份拼图继续组稿。', items.length);
    });
    el('Clear').onclick = () => commit([], '已清空组稿，可撤销。');
    el('Undo').onclick = () => {
      if (!previous) return;
      items = previous;
      previous = null;
      render();
      status('已撤销上一次组稿操作。');
    };
    el('Load').onclick = () => el('File').click();
    el('File').onchange = () => {
      const file = el('File').files[0];
      el('File').value = '';
      if (file) perform('正在检查组稿…', async () => {
        const added = await restore(file, items, status);
        commit(items.concat(added), '已追加 '+added.length+' 页。', items.length);
      });
    };
    el('Save').onclick = () => perform('正在保存组稿…', async () => {
      const blob = new Blob([JSON.stringify({format:FORMAT, items})], {type:'application/json'});
      check(blob.size <= maxFile, '组稿过大，请分册。');
      saveAs('slide-book.json', blob);
      status('已生成组稿文件，包含可见图片、文字和自定义页名。');
    });
    el('Pptx').onclick = () => perform('正在合成 '+items.length+' 页 PowerPoint…', async () => {
      const blob = await pptx(items.map(item=>item.page));
      saveAs('Figures.pptx', blob);
      status('已导出 '+items.length+' 页 PowerPoint，图片、编号和标题均可分别移动。');
    });
    el('').addEventListener('toggle', () => {
      if (!el('').open && selected !== -1) {
        selected = -1;
        preview(el('Preview'), null);
        el('List').querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      }
    });
    render();
  }
  return Object.freeze({snapshot, pptx, mount, parse, usage, checkPng});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SlideBook;
