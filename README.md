# 科研组图助手 0.3.0

**Origin Figure Composer** 是可离线使用的科研组图工作台。按物理尺寸排列坐标轴框，检查长刻度与图例所需空间，导出排版坐标或生成 Origin C 验证源码。

直接下载并打开 [Workbench.html](Workbench.html) 即可使用。这个版本包含实验性原生源码，尚无可安装的 OPX。真实图形需要 Windows Origin 在测试工程副本中验证。

[原生操作说明](native/README.md) · [总体设计](Origin-Figure-Design.md) · [测试结果](TESTS.md)

## 先体验布局

1. 用桌面浏览器打开 Workbench.html，无需安装依赖。预览中是示意曲线，浏览器不读取工程。
2. 默认六联图的轴框为 42 × 32 mm。点击 (c) 和“模拟长刻度”，第二道列间距会从 18 增至 27 mm，框宽变为 39 mm。把锁定宽度设成 42，系统会提示页面至少要 189 mm。撤销可回到上一步。
3. 打开“批量粘贴图窗短名”，按行填写 Origin 短名，或用逗号分隔。数量须与网格一致，大小写不同的同名图不能重复使用。按 Ctrl / ⌘ + Enter 应用。也可单独点击图框更换短名。设置页面和边距，填写估计或测得的文字外伸量。确认预览和表格。表格原点在左上，右、下为正。每行每列的输入用 Tab 或移开焦点确认。
4. 保存方案得到 layout.json，可重新载入。关闭浏览器前自行保存。坐标 CSV 可供手动定位或对照验收。文件包含布局、名称和字号偏好，不能代替数据归档。若使用共享设备，请注意图名可能包含研究信息。

## 再验证 Origin 原生流程

- 工作台支持 1 到 8 行、1 到 8 列。当前原生适配器只接收 2 至 24 张、满格、均匀间距、整数毫米页面和间距的组合。非均匀方案可继续使用 CSV。转换为等间距会改变布局，须复核。
- 点击“生成 Origin C 验证源码”下载 MyFigureGrid.c。直接使用默认六图时也可用 native/FigureGrid.c。两个文件提供同名函数，二选一。按照 [原生试验说明](native/README.md) 在测试项目副本中编译。先用 `ofc_check;` 只读检查，再决定是否执行 `ofc_merge;` 创建新图。
- 工作台左下方可选择刻度、轴标题与图例的 pt 值，复制面板内的实验命令。选择字号不会改变示意图，文字外伸量仍须据实填写。旧版方案会补入 8、9、8 pt 的默认值。
- 另有可选的 `ofc_merge_fonts 8 9 8;` 实验，供 2024b 及以后版本测试。它会另建组合图并尝试设置单行刻度、标准轴标题和图例的字号。原生代码尚未在 Origin 中编译或执行。先读 native/README.md，特别注意缺失对象与部分修改提示。
- 自定义方案可通过“导出参数 JSON”获得 grid.json，供独立 Python 生成器复核。它与工作台的 layout.json 用途不同。

## 交付范围

Origin-Figure-Design.html 提供可互动的设计说明，Origin-Figure-Design.md 可维护。文档中 P0 至 V2 是规划。现有原型只实现其中一部分。模板版本迁移、真实外边界自动测量、原生图窗预览、图源自动恢复、字体替换识别、PDF 验收和 OPX 安装尚未完成。

当前核心计算在浏览器中执行，Origin C 只消费指定网格并检查结果。后续原生实现应共享几何测试样本，遇到输出差异须显式报告。工程与数据另行归档。开源参考、许可与采用边界详见设计第 09 节。包内未捆绑第三方运行库。

## 数据和文件

| 文件 | 用途 |
|---|---|
| layout.json | 保存和重新打开工作台方案，保留各面板外伸量和字号偏好 |
| grid.json | 供原生代码生成器使用的规则网格，不包含字号或实际研究数据 |
| frames.csv | 以毫米导出轴框坐标与尺寸 |
| MyFigureGrid.c | 含图窗名称和排版参数的 Origin C 实验代码，运行前须核对目标工程 |

图号 (a)、(b) 只在工作台标识位置。实际科研数据、预览图中的示意曲线、自动编号不会写进导出的 C 文件。页面检查通过只代表几何空间符合输入值。

## 开发与复测

在解压后的 OriginFigure 目录中执行。工作台的组成文件位于 src，Python 构建脚本会重建 Workbench.html，编辑时以 src 下的文件及 native/FigureGrid.c 为准。

~~~text
python src/work.py
python src/work.py --check
node src/engine-test.js
node src/property-test.js
python -B native/test_grid.py
~~~

可选浏览器回归脚本为 src/browser.py，需要 Python Playwright 和 Chromium。可执行 `python -B src/browser.py`。默认为系统 chromium 或 Playwright 安装的 Chromium，也可用环境变量 OFC_CHROMIUM 指定路径。使用 Node.js 20 及以上版本运行几何测试，推荐 Python 3.12。测试记录与限制见 TESTS.md。

一条命令检查当前版本可用 `python -B src/verify.py`，加上 `--browser` 同时运行浏览器回归。两种检查都不会启动 Origin。
