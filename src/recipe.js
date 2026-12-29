// A recipe describes geometry and styling only. Never serialize the photo
// objects, captions, spare slots or future project metadata into this format.
const FigureRecipe = (() => {
  'use strict';
  const planner = typeof module !== 'undefined' && module.exports ? require('./mosaic.js') : Mosaic;
  const format = 'OFC-recipe-1';
  const pageFields = ['width','height','margin','gap','pattern','labels','pt','theme','dpi'];
  const styleFields = ['fit','x','y'];
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const between = (n,min,max) => Number.isFinite(n) && n >= min && n <= max;

  function check(ok, message = '版式模板无效，请使用「导出模板」保存的 JSON 文件。') {
    if (!ok) throw new Error(message);
  }

  function exact(obj, keys) {
    check(record(obj) && Object.keys(obj).length === keys.length &&
          keys.every(key => Object.hasOwn(obj,key)));
  }

  function page(s) {
    check(record(s));
    const {width,height,margin,gap,pattern,labels,pt,theme,dpi} = s;
    check(between(width,26,1000) && between(height,26,1000) &&
          between(margin,0,200) && between(gap,0,200) &&
          Number.isInteger(pt) && between(pt,5,60) &&
          ['lower','upper','number','none'].includes(labels) &&
          ['light','dark','clear'].includes(theme) &&
          [96,150,300,600,1200].includes(dpi) &&
          typeof pattern === 'string' && pattern.length <= 100,
          '版式模板的尺寸、间距、字号或排版参数无效。');
    const settings = {width,height,margin,gap,pattern,labels,pt,theme,dpi};
    const layout = planner.plan(settings);
    check(layout.ok, layout.errors.join(' '));
    return {settings, count:layout.frames.length};
  }

  function style(slot) {
    check(record(slot));
    const {fit,x,y} = slot;
    check(['contain','cover'].includes(fit) && [x,y].every(v => Number.isInteger(v) && between(v,0,100)),
          '版式模板的图片适配方式或裁剪位置无效。');
    return {fit,x,y};
  }

  function create(state) {
    const {settings,count} = page(state);
    check(Array.isArray(state.slots) && between(state.slots.length,count,26));
    const slots = Array.from({length:count}, (_,i) => style(state.slots[i]));
    return {format,plan:{...settings,slots}};
  }

  function apply(recipe,state) {
    exact(recipe,['format','plan']);
    check(recipe.format === format, '版式模板版本不支持，或选中了拼图方案文件。');
    const {plan} = recipe;
    exact(plan,[...pageFields,'slots']);
    const {settings,count} = page(plan);
    check(Array.isArray(plan.slots) && plan.slots.length === count,
          '版式模板中的面板数量与布局不符。');
    check(record(state) && Array.isArray(state.slots) && state.slots.length <= 26);

    // Keep the same local asset references as the undo system. A smaller
    // layout changes visibility only; the remaining local slots stay intact.
    const slots = Array.from({length:Math.max(count,state.slots.length)}, (_,i) => {
      const local = i < state.slots.length ? state.slots[i] : {photo:null,caption:''};
      check(record(local));
      if (i >= count) return {...local};
      exact(plan.slots[i],styleFields);
      return {...local,...style(plan.slots[i])};
    });
    return {...state,...settings,slots};
  }

  return Object.freeze({create,apply});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FigureRecipe;
