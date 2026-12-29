# FigureKit API 1

用图片的像素尺寸、可选轴框和字高，离线推荐版式或检查指定排版。单文件 `figure-kit.js` 在 Node.js CommonJS 和现代浏览器中运行，无需安装 npm 包。它只计算版面和印前指标，实际取图、读写工程、裁剪和成品导出由工作台或批处理工具负责。

## 立即试用

在包含 `figure-kit.js` 和 `example.js` 的目录执行 `node example.js`。示例用四张留白不同的图，输出推荐版式、图片面积占比、最低有效 DPI 和各图的轴框与字高。也可在自己的 CommonJS 脚本中调用。

```js
const FigureKit = require('./figure-kit.js');
if (FigureKit.apiVersion !== 1) throw new Error('需要 API 1');
const options = {
  width:180, height:120, priority:'resolution',
  panels:[{w:1500,h:900}, {w:1200,h:900}]
};
const choices = FigureKit.recommend(options);
if (choices.length) {
  const best = FigureKit.inspect({...options, pattern:choices[0].pattern});
  console.log(best.pattern, best.report.summary.minDpi);
}
```

浏览器使用普通脚本标签，先加载 SDK 再调用 `window.FigureKit`。需要编号或面板标题时，传入与目标字体一致的文字宽度测量函数，返回值单位为毫米。

```html
<script src="./figure-kit.js"></script>
<script>
  const ctx = document.createElement('canvas').getContext('2d');
  function measure(text, bold, pt) {
    ctx.font = (bold ? 'bold ' : '') + '100px Arial, sans-serif';
    return ctx.measureText(text).width / 100 * pt * 25.4 / 72;
  }
  const result = window.FigureKit.inspect({
    pattern:'AB', labels:'lower',
    panels:[{w:1200,h:900,caption:'处理前'}, {w:1500,h:900,caption:'处理后'}]
  }, measure);
  console.log(result.report.summary);
</script>
```

## 参数与结果

- `panels` 按顺序列出 1 至 26 张可见图片的 `{w,h}`，单位为原图像素。使用方向校正后的整图尺寸。单边最多 16384，单图最多 3200 万像素，合计最多 9600 万像素。省略候选图和原图文件名。SDK 按整图等比例放置。
- `width`、`height`、`margin`、`gap` 为毫米，默认依次为 180、120、7、4。`dpi` 默认 300，可选 96、150、300、600、1200。`labels` 可选 none、lower、upper、number，默认 none。`pt` 为 5 至 60 的整数字号，默认 10。
- `axisMode` 默认 off。选择 width、height 或 text 时要提供有效标定。每张参与对齐的图片传入 `axis:{x,y,w,h}`，以原图左上角为原点，宽高至少 2 px。按字高对齐时，每个已标定轴框需另含 `textPx`，即同字体同一字符的实测墨迹高度。未标定图片不参与对齐。
- `inspect(options, measure)` 检查 `pattern` 指定的字母网格。示例 `AAB/AAC` 表示左侧大图和右侧上下两张图。使用 `.` 留空，重复字母必须连成矩形。要求面板数与图片数一致。
- `recommend(options, measure)` 返回按目标排序的候选项数组。默认 `priority:'balanced'` 兼顾占比与最小图面积，area 优先面积，resolution 优先减少清晰度不足的图片数。无可用候选时返回空数组。参数错误或指定版式无法排入时请捕获异常。
- 每项含 `pattern`、`coverage`、`minAreaMm2` 和 `report`。占比是图像总面积除以去掉页边距的页面面积。`report` 使用 OFC-proof-1，含面板坐标、有效 DPI、目标像素和可选标定指标。输出不记录原图、文件名或标题文字。调用方提供的测量函数会接触标题和编号，请使用可信的本地实现。

## 和工作台交换数据

API 版本与工程文件版本分别管理。请从应用侧提取可见面板的元数据，再构造上述参数。不要直接将工程 JSON 传给 SDK。

| 来源 | 接入方式 |
|---|---|
| 未标定的 OFC-collage-1，包括 Origin Capture | 从解码后的图片读取尺寸，使用 `axisMode:'off'` |
| 含标定的 OFC-collage-2，包括 Matplotlib 导出和通过校验的 Origin 图层 | 传入可见整图的 `w`、`h` 和对应 `slot.axis`。Origin 图层建议默认仅记录，核对后再启用对齐 |
| 有裁剪、候选图、空位的工程 | 精确复核请用工作台印前检查。推荐整图版式时排除候选图和空位，不传入裁剪焦点。所有有标定的图均未参与时选 off |
| OFC-book-1 | 这是已确认的逐页快照，使用工作台「导入组稿」恢复。请保留原始单页工程以便重新标定 |

## 从源码构建

在仓库根目录执行 `python -B src/sdk.py --output sdk/figure-kit.js`，已有文件会被保留。只运行 `python -B src/sdk.py` 可在临时目录核对 CommonJS、独立脚本环境和示例。加 `--browser` 还会启动离线 Chromium，需要 Python Playwright。源码树中也可直接运行 `node sdk/example.js`。
