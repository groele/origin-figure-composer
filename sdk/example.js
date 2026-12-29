// Run with Node.js. In a standalone package the SDK is beside this example.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const FigureKit = fs.existsSync(path.join(__dirname, 'figure-kit.js'))
  ? require('./figure-kit.js') : require('../src/figure-kit.js');

if (FigureKit.apiVersion !== 1) throw new Error('需要 FigureKit API 1。');
const options = {
  width:180, height:136, margin:7, gap:4, dpi:300,
  axisMode:'width', priority:'balanced',
  panels:[
    {w:1370,h:879,axis:{x:225,y:55,w:1080,h:648,textPx:35}},
    {w:1560,h:960,axis:{x:300,y:116,w:1080,h:648,textPx:35}},
    {w:1395,h:889,axis:{x:245,y:36,w:1080,h:648,textPx:35}},
    {w:1458,h:906,axis:{x:258,y:80,w:1080,h:648,textPx:35}}
  ]
};
const choices = FigureKit.recommend(options);
if (!choices.length) throw new Error('请检查页面尺寸与留白。');
const {pattern,coverage,report} = FigureKit.inspect({...options, pattern:choices[0].pattern});
console.log(JSON.stringify({
  pattern, coveragePercent:Number((100*coverage).toFixed(2)),
  minDpi:Math.floor(report.summary.minDpi),
  axesMm:report.panels.map(p => ({panel:p.id, width:p.axisMm.w, height:p.axisMm.h, text:p.textMm}))
}, null, 2));
