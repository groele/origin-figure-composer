# 图联 FigureLink · OriginPro 工具栏试用说明

此为 1.0.0-rc.1 离线工具包中的实验性工具栏，采用 Origin 用户自定义按钮和内嵌 Python。请在 Windows Origin 的测试工程副本中试用。需要 Python 3.8 或更高版本、PyOrigin 和 originpro。工具栏与图窗读取已通过模拟接口测试，尚待真实 Origin 验收。当前包不含 OPX 安装器。

## 第一次使用

1. 在 Origin 的 Script Window 输入 `%Y=` 并按 Enter，查看当前用户文件目录。将压缩包中的整个 `OriginFigureComposer` 文件夹复制到该目录。确认 `OriginFigureComposer\Workbench.html`、`OriginFigureComposer\OFCBridge.ogs` 和 `OriginFigureComposer\origin_bridge.py` 在同一层。如已有同名文件夹，先保留旧版本及里面的个人方案。
2. 在 Script Window 执行下方第一条命令测试。能打开工作台后，在 View → Toolbars → Button Groups 中选 User Defined，选一个未使用的按钮并打开 Settings。将 File Name 指向刚才的 `OFCBridge.ogs`，Section Name 填 `Capture`，设置提示文字“批量取图”，把按钮拖到工具栏。也可为其他入口分配空闲按钮。
3. 任何按钮均可用对应的命令代替。每次只运行一行。若默认浏览器不受支持，可直接在新版 Chrome 或 Edge 中打开 Workbench.html。

| 入口 | Section Name | Script Window 命令 |
|---|---|---|
| 打开工作台 | Workbench | `run -pyf "%YOriginFigureComposer\origin_bridge.py" "workbench";` |
| 批量取图 | Capture | `run -pyf "%YOriginFigureComposer\origin_bridge.py" "capture";` |
| 打开拼图 | Collage | `run -pyf "%YOriginFigureComposer\origin_bridge.py" "collage";` |
| 只读检查 | Diagnose | `run -pyf "%YOriginFigureComposer\origin_bridge.py" "diagnose";` |
| 取当前文件夹打开的图 | Quick | `run -pyf "%YOriginFigureComposer\origin_bridge.py" "quick";` |
| 按方案取图并尝试标定 | Calibrate | `run -pyf "%YOriginFigureComposer\origin_bridge.py" "calibrate";` |

## 直接取图，无需先创建方案

1. 在 Origin 工程当前文件夹打开需要的图窗，关闭不希望带入的图窗。先执行 **Diagnose**，查看宿主与 Python 版本、工具栏关键文件及可尝试复核的图数。Python 控制台按 A、B、C 等面板顺序打印图层宽高占比和 X、Y 刻度字号。该入口不导出图片、不写文件、不显示项目路径或图窗名称。
2. 点 **Quick**，核对提示框中的图窗短名、顺序及目的目录。按取消不会开始导出。按确定将当前文件夹中已打开的 1 至 26 张非嵌入图按 Origin 返回的顺序排入 180 × 136 mm 网格，末行不够的位置留空。需要严格指定顺序时用下面的方案取图流程。
3. 结果保存在用户文件目录中的 `OriginFigureProjects` 文件夹。若同名文件已存在，会自动递增编号。Quick 尝试打开本地工作台，点「打开拼图」选择刚生成的 JSON 文件。如果浏览器拦截了自动打开，已保存的工程仍可手动加载。

单行刻度字号读取需 Origin 2024b 或更新版本。多行标签、关联图层、字体替换和图层缩放可能影响实际显示。源图设置相同也可能因缩放导致成品字高不同。请在工作台中测量相同刻度字符复核。

## 按方案从图窗到 PPTX

1. 打开工作台，在「Origin 组图」里选择行列、纸张，批量粘贴已打开工程的图窗短名并应用，确认表格顺序。展开「从 Origin 批量取图」，下载 `layout.json`。将文件放到可写的本地研究目录。
2. 回到 Origin，点击 **Capture** 并选择该文件。此入口保持旧格式。要尝试读取原生图层位置时，用 **Calibrate** 选择同一个方案。脚本先按短名和大小写检查所有图窗，再逐张将整页导出为 PNG。在取图结束前，请勿切换或修改工程。取消选取不会开始导出。
3. 成功后，方案所在目录中会新增 `origin-collage.json`。有同名文件时会追加数字。脚本不请求改写图窗属性、合并图页或保存工程。若提示失败，请核对 Python 控制台、短名、导出权限及空间。先前成功的方案会保留。
4. 进入「图片拼图与 PPT」，点击「打开拼图」选择新文件。工作台保留页面尺寸、行列和图序，将整页图片按新网格等比放入。规划器中的外伸量及刻度字号不参与整页图像排版。检查编号、焦点、图例和有效 DPI 后，再点击「PowerPoint · PPTX」。
5. 需要重复排同一系列图时，点「导出模板」。下次先打开新拼图，再点「套用模板」。检查候选区与裁剪边缘。浏览器不会自动保存，关闭前请保存拼图。

## 原生图层预标定（实验性）

**Quick** 和 **Calibrate** 会尝试用 Origin 的图层位置辅助标定。仅在取图前后图层尺寸一致、单个未关联的非三维图层、单位为页面百分比时继续。脚本从图页宽高和横纵分辨率计算实际比例，按导出 PNG 的实际宽高将图层位置换算为像素坐标。随后检查预期四边是否都存在连续、对比明显的细线。

- 像素复核需要 Origin 内嵌 Python 中的可选组件 Pillow，可用 Origin 的 Python 包管理器安装。缺少 Pillow 不影响取图，工作台仍可在本地定位或手动标定。
- 对于透明背景、非 RGB 图像、像素数超过 800 万、过小轴框、导出页边距变化或四边不完整的图，脚本会跳过预标定并在 Python 控制台说明原因。L 形轴可在工作台中另行定位。边框、网格或遮挡均可能造成误判，请逐图复核。
- 有候选轴框时，工程写为 OFC-collage-2，初始采用「原始排版」。核对辅助线、补标未识别的图后，再选「轴框等宽」等模式。没有可用候选框时写成 OFC-collage-1。两种情况均保留原图。
- 未通过实机验收前，建议先用一张已知的完整四边图和一张多层图检查。导出时留意之前的紧裁、导出主题、图层实际单位与轴线位置。脚本不会修改这些设置。只需原图时使用 **Capture**。

## 图内坐标轴和刻度字号

1. 先用工作台的「四图对齐示例」比较原始排版和轴框等宽。换成实际图后，选「完整显示」，再点「标定轴框」和「自动定位未标定图」。逐图核对轴线中心。可放大、手动拖框或填写像素坐标。多坐标轴、复杂背景时请优先手动标定。
2. 想比较刻度大小，可用「测量字高」在每张图上量同一个字，例如数字 0 的墨迹高度。选择「参考字等高」可等比缩放整张图。选择「轴框等宽」再查看源图字号调整建议，可按参照面板估算各图在 Origin 中需调整的字号倍率，保持页面与轴框尺寸重新导出、替换并复测。
3. 检查宽差、高差、字高差及跳过数量，再导出。辅助线不会出现在成品中。选择铺满裁剪会暂停该图标定，换图将清除该图标定。含标定的工程采用 OFC-collage-2，需要使用此预览版或更新版本重开。

## 范围和隐私

- Capture 与 Calibrate 使用的方案须为满格，1–8 行、1–8 列且总数不超过 26，满足条件的最大满格为 5×5。纸张边长 26–1000 mm。图名为 1–13 个英文字母或数字，字母开头。脚本按每格宽度估算 300 DPI 所需的 PNG 宽度，受像素预算限制。请以导入后的印前检查为准。
- 图片合计最多 32 MiB、9600 万像素，单图最多 3200 万像素、长边 16384 px。过大请拆分，必要时先在 Origin 降低导出尺寸。像素定位结果需要人工确认，工作台不会重写位图文字或回写 Origin。
- 取图结果和拼图工程包含完整图片和文件名。页面图章、图注和研究数据可能可见。请保存在适当的本地目录。不要把工程当作纯模板发送。
- 候选版验收时，先在副本中用两张已知图核对短名、顺序、候选区、实际字号和画面。分别试验缺失图窗、主动取消和重复导出。核实没有新增图页或改写源图。再用目标版本 PowerPoint 打开 PPTX，检查独立图片和文字框、字体及页宽高。
- 卸载时解除自定义按钮绑定，保留个人方案并移走专用文件夹。无需修改注册表或替换 Origin 的系统脚本。

[Origin 自定义按钮](https://docs.originlab.com/origin-help/userdef-custom-toobar-button/) · [按钮设置](https://docs.originlab.com/origin-help/buttonsetting-dialog/) · [内嵌 Python 命令](https://docs.originlab.com/labtalk/ref/run-cmd/) · [图窗查找](https://docs.originlab.com/originpro/namespaceoriginpro_1_1project.html) · [图页导出](https://docs.originlab.com/originpro/classoriginpro_1_1graph_1_1GPage.html)

针对 Origin 版本差异，可查阅官方文档中的 [图窗范围与查找](https://docs.originlab.com/originpro/namespaceoriginpro_1_1project.html)、[版本与确认对话框](https://docs.originlab.com/originpro/namespaceoriginpro_1_1utils.html)、[对象属性读取](https://docs.originlab.com/originpro/classoriginpro_1_1base_1_1BaseObject.html)、[图页尺寸](https://docs.originlab.com/labtalk/ref/page-obj/)、[图层单位和位置](https://docs.originlab.com/labtalk/ref/layer-obj/)及[刻度字号](https://docs.originlab.com/labtalk/ref/layer-axis-label-obj/)。
