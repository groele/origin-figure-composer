# Origin 六图组版验证

这是供 Windows Origin 实机验证的 Origin C 源码原型。已核对官方接口并通过离线生成器测试，**未在 Origin 编译或运行**。请在测试项目副本中操作，编译或检查失败就停止。默认六图可直接使用 FigureGrid.c，无需 Python。

## 在测试项目中运行

1. 准备短名精确为 Graph1 至 Graph6 的普通单图层二维直角坐标图。确认使用单组 X、Y 轴，无断轴、比例锁、联动或插图。代码检查页类型、短名、图层数、三维标志、坐标系和全部可枚举绘图的类型编号。只接受 200 至 203，即折线、散点、线加点、普通柱图。复杂坐标轴、嵌入对象及数据关联仍需人工确认。
2. 在 Origin 的 Code Builder 中打开 FigureGrid.c，通过 File → Add to Workspace 加入工作区，执行 Build 并在 Output 确认编译和链接无误。同时只加载一个版本。若曾生成自定义文件，请先从工作区移除旧版本，避免调用同名函数。
3. 在 Origin 的 Script Window 单独输入 `ofc_check;` 并按 Enter。此步只检查并打印计划。若出现 STOP，请根据窗口短名与绘图 ID 定位问题。核实打印出的图名、次序、尺寸与计划一致。
4. 需要生成图时，单独执行 `ofc_merge;`。它立即重新检查，再调用一次 merge_graph，请求保留源图并新建图页。每次执行都会请求新图。过程中不要切换项目或同时改图。代码不删除图页、不写入源图属性、不改全局变量、不保存项目、不导出文件。
5. 在新图的 Plot Details 核对页面尺寸、图层与数据次序。若提示 REVIEW，可能已经创建部分结果，程序不自动清理。先检查测试副本，必要时关闭副本并放弃本次未保存的更改。

## 验证目标

默认 180 × 96 mm，横向优先，2 行 3 列，左、右、上、下边距依次为 14、4、6、10 mm，间距为 18、16 mm。目标轴框为 42 × 32 mm，列起点为 14、74、134 mm，行起点为 6、54 mm。程序要求原图页短名集合保留且仅新增一个图页。它比较合并前后源图与新图各图层的绘图数量和类型次序，再读回图层数、缩放模式、因子以及轴框坐标与宽高。几何容差为 0.1 mm。

类型序列相同的两条曲线被调换时，这些检查无法识别。仍需人工核实成图页面、各层数据与坐标范围、源图完整性、标题和图例越界、实际字号。固定缩放因子 1 仅避免图层缩放时再改变字号。默认命令不会统一不同字号，也不会自动避让文字。不同 Origin 构建对参数和单位换算的支持须在实机核实。

## 可选的字号实验

仅供 Origin 2024b 或更新版本的测试副本。先核对普通合并效果，另一次试验时在第 4 步用 `ofc_merge_fonts 8 9 8;` 代替 `ofc_merge;`，三个整数依次为刻度、轴标题、图例的目标 pt，范围 1 至 100。两种命令各自新建图，不能对上次成图就地修改。

只有发现唯一新图、来源通过复查且几何与缩放读回通过后才尝试在新图上工作。先读取所有支持的字号属性，再写入并重查。只处理单行下方 X 和左侧 Y 刻度、标准名称 XB、YL 和 Legend。缺少的对象跳过，最终状态为 REVIEW。若在各阶段间检测到具名对象出现或消失，停止操作。属性访问失败时停止，可能留下部分修改的新图。手动核实原图、源数据绑定、页面文字、局部富文本、越界与成品实际字号。该实验不修改字体族，不处理多行刻度或自定义对象，不承诺不同构建的兼容性。

依据为 [刻度属性](https://docs.originlab.com/labtalk/ref/layer-axis-label-obj/)、[文字属性](https://docs.originlab.com/labtalk/ref/graphic-objs/) 和 [按图层执行](https://docs.originlab.com/originc/ref/layer-lt_execute/)。在目标构建检验后再决定能否作为稳定功能。

## 使用自己的规则网格

从工作台点击“生成 Origin C 验证源码”，即可直接获取带当前参数的 MyFigureGrid.c，使用方法同 FigureGrid.c。下列 Python 生成器仅用于需要批处理或复核源码的情况。


以 grid.json 为样例。仅支持等距满格，图名按行排列，大小写不敏感去重，必须以英文字母开头，共 1 至 13 个 ASCII 字母或数字。版本为整数 1。每边总尺寸为 1 至 1000 mm，边距和间距为 0 至 999 mm，行列各 1 至 24，总图数为 2 至 24。各数值仅接受整数，每个轴框的宽、高须为正。通过这些限制不保证实际文字放得下。

在包含 native 子目录的项目根目录中使用 Python 3.8 以上执行以下命令。生成器只使用标准库，需保留同目录的 FigureGrid.c 模板。输出路径必须是尚不存在的 .c 文件。生成器不启动 Origin。将生成的 my_layout.c 代替默认源码执行上述步骤。

```text
python native/compile_grid.py native/grid.json my_layout.c
```

离线自测命令为 `python -B native/test_grid.py`。它覆盖默认配置再生成、命令静态检查、单行单列、零间距、输入格式、重复图名、脚本字符拒绝、命令行异常输入和已有文件保护。它无法验证 Origin 宿主行为。

## 官方依据

- [编译源码](https://docs.originlab.com/codebuild/compiling-origin-c-files/) 和 [调用函数](https://docs.originlab.com/originc/guide/using-compiled-functions/)
- [merge_graph 参数](https://docs.originlab.com/x-function/ref/merge_graph/) 和 [官方合并示例](https://github.com/originlab/Python-Samples/blob/main/4.%20Graphing/Merge%20Graphs.py)
- [坐标系](https://docs.originlab.com/originc/ref/graphlayer-getcoordinatetype/)、[三维标志](https://docs.originlab.com/originc/ref/is_3d_graph/)、[绘图类型](https://docs.originlab.com/originc/ref/dataplot-getplottype/) 和 [类型编号](https://docs.originlab.com/labtalk/ref/plot-type-ids/)
- [图层位置](https://docs.originlab.com/originc/ref/layer-getposition/)、[单位换算](https://docs.originlab.com/originc/ref/layer-unitsconvert/) 和 [缩放因子](https://docs.originlab.com/originc/ref/graphlayer-getscaleelements/)
