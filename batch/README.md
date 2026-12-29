# 批量组图与印前检查

适合成批处理不同样品、实验或补充材料。每个输入对应一项独立任务。桌面工作台负责实际排版，批处理脚本按相同规则导入、检查并导出。单个任务失败会继续处理后面的输入。

## 首次运行

在含有 batch 文件夹的目录打开终端。推荐 Python 3.12。依赖初次安装可能需要网络，日常处理使用本机浏览器和文件，无需启动服务器。

```sh
python -m pip install "playwright>=1.50" "pypdf>=5"
python -m playwright install chromium
python batch/ofc_batch.py --help
```

已有 Chromium 时可以通过环境变量 OFC_CHROMIUM 指定可执行文件，也可使用系统 PATH 下的 chromium。仅生成 PPTX、SVG、PNG 或检查报告时可省去 pypdf。脚本优先寻找项目根目录下的 Workbench.html，其次使用 OriginFigureComposer/Workbench.html。可用 `--html` 指定其他受信任的本地工作台。

## 常用命令

下列示例假设已在工作台保存拼图工程，或把一组照片放进各自目录。实际使用时请替换为本机路径。

**批量生成成品**。每份输入生成独立的 PPTX、SVG、PNG、PDF 和印前报告。

```sh
python batch/ofc_batch.py first.json second.json "实验三" "测量结果.pptx" -o results
```

**复用版式**。先在工作台确认版式、标题字号、边距及裁剪方式，导出 figure-recipe.json。两个图片目录各自的图片数须与模板面板数一致。

```sh
python batch/ofc_batch.py "样品 A" "样品 B" -o results --recipe figure-recipe.json --formats pptx,png --dpi 600
```

**检查论文插图**。要求所有面板达到 300 DPI，轴框等宽误差最多 0.02 mm，参照字符的字高差最多 0.1 mm。仅输出印前报告和任务记录。可以在通过检查后将 `--formats proof` 改为 `--formats pdf,svg`，按同一组标准生成成品。

```sh
python batch/ofc_batch.py chapter1.json chapter2.json -o reviewed --formats proof --min-dpi 300 --max-width-delta 0.02 --max-text-delta 0.1
```

**断点续跑**。重复同一个命令并添加 `--resume`，校验已导出的成品，复用匹配项目。

```sh
python batch/ofc_batch.py first.json second.json -o results --resume
```

## 输入和输出

| 输入 | 处理规则 |
|---|---|
| 拼图工程 JSON | 支持 OFC-collage-1 与 OFC-collage-2。保留页面、图序、标定和候选区。Origin 布局规划文件、检查报告和模板不能当作工程 |
| 图片目录 | 读取当前目录中的 PNG、JPEG、WebP，按文件名自然排序，panel2 排在 panel10 前。忽略子目录、点号开头的文件和其他格式。每组 1–26 张 |
| 单张图片 | 单个文件生成一个面板。需要多图一页时请将它们放在同一个目录中 |
| PPTX、DOCX、XLSX | 提取内嵌位图，按工作台规则排列。源文档中隐藏、被裁掉的内容也可能出现，分享前务必检查。不会保留源页顺序、图表数据或幻灯片布局 |

图片总量、像素上限与工作台一致。只允许相同面板数的模板。含「铺满裁剪」的工程可以原样输出。如需为它换模板，请先在工作台操作，核对新裁剪区域后再保存。这个限制可避免批处理意外带出候选图片或原先隐藏的像素。原始图片目录和 Office 文件没有轴框标定，若需标定，请先用工作台或 Matplotlib 接口保存工程。

- `--formats` 接受逗号分隔的 pptx、png、svg、pdf。单独指定 proof 仅做检查。每个成功任务均附 figure-proof.json。
- 批处理 PDF 使用 Chromium 在隔离页面中打印工作台导出的 SVG，再用 pypdf 将纸张精确裁至毫米尺寸。通常能检索编号与标题。图内文字仍为位图，透明区域按白纸显示。请安装需要的中英文字体，并核对字体替代与打印颜色。工作台的单击 PDF 导出使用整页位图。
- `--dpi` 可设为 96、150、300、600 或 1200，控制目标 DPI 和 PNG 输出。改变该值不能给原图增加细节。`--min-dpi` 按成品中所有可见图的实际分辨率判断。
- `--max-width-delta`、`--max-height-delta`、`--max-text-delta`、`--max-left-delta` 和 `--max-bottom-delta` 分别限制轴框宽、高、参照字高、左边距和下边距的最大差值，单位均为毫米。边距相对于每个面板的可用区域计算。开启任一项时，至少需要两张图，且所有可见面板均须标定并完整显示。限制字高差还需要逐图测量同一字符。检查依据是印前几何值，不能验证源图标定是否正确。
- `--timeout` 设置单次浏览器操作的超时秒数，默认 60。

## 结果、复用和恢复

终端显示输入序号和任务状态。每次生成独立的 run-*.json，按输入顺序记录结果、耗时及成品目录。成功任务保存在 job-*/ 内，含 SHA-256 清单 manifest.json。任务记录省略输入路径、文件名及图题。记录中的序号对应命令中的第几个输入。请保管好本地原始工程和含有研究内容的成品。

默认每次都新建结果，旧文件保持原样。仅对自己可信的输出目录启用 `--resume`。脚本比对输入内容和顺序、版式、检查条件、输出设置、工作台、脚本及主要运行环境版本，逐个核对成品的摘要。文件缺少、改动或检测条件变化时重新生成。系统字体或色彩环境发生变化后，请去掉 `--resume` 重新出图。复用不会恢复先前被手动删除的内容。

批次只启动一次浏览器，不同任务使用隔离的离线上下文，按顺序处理以限制大图内存占用。私有输入快照放在系统临时目录中，每项成品全部成功后才移到结果目录。Ctrl+C 会尝试清理当前任务，已完成任务保留。强制终止或断电可能留下临时文件，重跑时不会复用未完成的任务。

程序返回码为 0 表示全部完成或复用，1 表示部分任务失败，2 表示参数或环境错误，130 表示捕获到中断。

## 复测

在源码仓库根目录执行 `python -B batch/test_batch.py`。除运行依赖外需 Pillow 和 PyMuPDF。测试使用临时数据，主动触发无效工程、模板不匹配、缺少测量、分辨率不足及中断，命令行会出现预期的失败提示。最后核对退出码与验证结论。
