# 图联 FigureLink · OriginPro 与 PowerPoint 双端协同

同一组图可以反复更新。用 OriginPro 保留曲线和源数据，用图联统一轴框、刻度字高与页面，再到 PowerPoint 里编辑标题、编号和讲解内容。三个环节通过本地文件交接，无需启动服务器。

**先试无宏流程**。完整工具包打开 `OriginFigureComposer/Workbench.html`，源码包直接打开根目录的 `Workbench.html`。点击「体验四图对齐」，再展开「双端协同」。选择 PowerPoint 16∶9，导出 PPTX 后直接用 PowerPoint 打开。在单页上分别移动一张图、一个编号和一段图注。图内文字仍为像素。

| 任务 | OriginPro | 图联工作台 | PowerPoint |
|---|---|---|---|
| 首次组图 | Capture 按方案取图或 Quick 取当前文件夹图窗 | 打开取图工程 → 核对标定 → 保存拼图 | 打开导出的 PPTX |
| 更新数据 | 保持短名，再次取图 | 打开旧拼图 → 按图名换图 → 复核 → 另存并导出 | 追加新页并比较，手动保留需要的批注 |
| 复用汇报图 | 可选用原图替换低清图片 | 添加 PNG 或「从 Office 提取」 | 插件可将选中图表、图片或组合导出为 PNG |

## 一　OriginPro 端

完整工具包见 `OriginFigureComposer/INSTALL.md`。源码包见 `native/INSTALL.md`，可在源码根目录运行 `python -B src/plugin.py --output OriginFigureComposer.zip` 获取配好目录的工具栏试用包。请保留安装文件夹名 OriginFigureComposer 和 OFC 文件格式，兼容已有方案。

1. 在测试工程副本上配置按钮。先运行 Diagnose 核对环境。按指定图窗取图时，从「Origin 组图」保存 `layout.json`，用 Capture 选择该文件。
2. 希望附带轴框时可尝试 Calibrate。仅在单图层且导出图像符合复核条件时写入候选轴框。逐图检查四边和图例，必要时手工标定。
3. 在「图片拼图与 PPT → 双端协同」点「打开取图工程」，载入 `origin-collage.json`。完成排版后另存 `collage.json`。关闭前单独保存源工程与多页组稿。

## 二　更新同一组实验图

打开原来的 `collage.json`，点击「双端协同 → 按图名换图」，选择新的取图 JSON。更新时使用原图文件名，如 Graph1.png。新旧可见图片的短名和大小写都须匹配，顺序可以不同。新取图工程须无空位、无候选。拒绝重名、缺图、额外图和裁剪图片。不要把不同实验中恰巧同名的图混用。

工作台保留已有图序、空位、候选、页面和标题。换图只接受新图携带的标定，先显示原始排版。逐图核对内容、轴框和字高后再启用对齐，可撤销整次换图。批处理方法见 [换图脚本说明](integrations/REFRESH.md)。

已有的 PPTX、旧组稿快照和源 OPJU 均不会随之更新。更新某张幻灯片时，先加入新版，在 PowerPoint 中保留需要的注释、动画和链接，再决定如何处理旧页。若需要把整套组稿合并成 PPTX，请统一页宽和页高。

## 三　PowerPoint 端试用

适用 Windows 桌面 PowerPoint。工具包提供可审阅的 VBA 模块与功能区构建脚本。未提供预编译、签名的 PPAM，未在真实 PowerPoint 中编译验收。若单位禁用宏或脚本，直接使用上面的无宏流程。请遵守现有安全策略，只运行审核过的本地代码。

### 在测试文稿中试用

1. 新建空白文稿，按 Alt + F11。在 VBA 编辑器选择该文稿的工程，通过「文件 → 导入文件」导入 `powerpoint/FigureLink.bas`，再使用「调试 → 编译 VBAProject」检查。另存为启用宏的测试文稿 .pptm。
2. 在测试文稿中按 Alt + F8，按下表选择入口。选取可信的本地驱动器路径，避免网络共享路径。模块不会自动运行或保存文稿。

| 入口 | 功能区名称 | 操作 |
|---|---|---|
| FLWorkbench | 打开组图工作台 | 保持文稿打开，选择工具包里的 Workbench.html，用默认浏览器打开 |
| FLImport | 追加组图幻灯片 | 选择已关闭的图联 PPTX。按 0.1 pt 容差检查页面尺寸，相符时追加到当前可写文稿末尾，否则可确认新建匹配尺寸的文稿 |
| FLExport | 导出所选对象 | 在一页选中完整对象，选择父目录。在新建子目录中按上边缘、左边缘、叠放层次排序，生成 01.png 等文件。组合图作为一张图 |

选中对象导出为位图，请复核照片裁剪、组合边界及有效 DPI。工作台每份拼图最多 26 张图片，合计 32 MiB。追加时 PowerPoint 可能套用目标主题。请在另存前检查页数、文字、图片位置和字体。若出现中途失败，请核查提示位置以后的页面及输出目录，原文稿可从备份恢复。

### 生成带功能区的加载项

1. 确认三个宏在空白测试副本中可用。将仅含本模块的干净文稿用 PowerPoint 自带的「另存为 → PowerPoint 加载项」保存为 `FigureLink-base.ppam`，放在工具包根目录并关闭。请勿通过改扩展名生成该文件。
2. 在工具包根目录、组织允许的 PowerShell 环境下运行下方命令。脚本需要同目录的 customUI.xml，输入应为无既有功能区、未签名且未加密的 PPAM。

```powershell
powershell.exe -NoProfile -File .\powerpoint\Build-FigureLink.ps1 -Source .\FigureLink-base.ppam -Output .\FigureLink.ppam
```

3. 脚本仅为副本加入功能区，不能证明基础文件中的 VBA 来源。按组织政策完成审核和签名。进入「文件 → 选项 → 加载项」，在「管理」里选择 PowerPoint 加载项，点击「转到 → 添加新项」，选择生成的 FigureLink.ppam。核对「图联 FigureLink」选项卡和三个按钮。
4. 请在同一管理页面卸载或取消加载后再换版本。保留原始模块、基础文件和测试文稿。OriginPro 端移除自定义按钮即可，不要删除个人方案目录。

## 实机验收

在副本上分别测试取消、尺寸不符、相同尺寸追加两页、图名换序、缺图、中文路径、部分导出失败和关闭重开。记录操作系统、Office、OriginPro 和 originpro 版本，核对源图未改动、图片与文字仍可独立选择、没有意外覆盖。组稿和宏不会自动回写图表数据。
