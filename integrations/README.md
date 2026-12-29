# 把 Matplotlib 图表送到科研组图助手

适用于仍能运行绘图脚本的场景。可以在导出时直接记录每张图的绘图区位置，省去在图片上重新定位坐标轴的操作。工作台在本地读取工程，无需运行 Python 服务。

## 试用四图工程

1. 已有示例工程时，用 Chrome 或 Edge 打开 Workbench.html，选「图片拼图与 PPT → 打开拼图」，载入 `OriginFigure-Matplotlib.json`。含标定的工程需使用 0.5.0-dev.2 或更新的兼容版本。
2. 切换「原始排版」与「轴框等宽」。这四张图的原始留白不同，但绘图区比例相同。相同字体下的刻度数字 0 也有相同的相对高度，因此选等宽后，轴框高度和参照字高也能同时对齐。
3. 展开「印前检查」核对轴框大小、字高、裁剪、有效 DPI 和建议倍率。导出为 PPTX 后，编号和标题可编辑，图表是独立位图。脚本和数据仍由 Python 管理。

要从头生成示例，请在本目录运行以下命令。示例使用 NumPy 和 Matplotlib，已在 Python 3.12、Matplotlib 3.10.8、NumPy 2.3.5 下验证。

```sh
python -m pip install numpy matplotlib
python example_matplotlib.py my-example.json
```

## 接入自己的脚本

将 `matplotlib_ofc.py` 放在脚本旁。在绘图完成、关闭 Figure 前调用。下例用两个不同 Figure，一张整图选一个主坐标轴。

```python
import matplotlib.pyplot as plt
from matplotlib_ofc import save_collage

_, a = plt.subplots(figsize=(4, 3), dpi=300, layout="constrained")
_, b = plt.subplots(figsize=(5, 3), dpi=300, layout="constrained")
a.plot([0, 1, 2], [1, 3, 2])
b.plot([0, 1, 2], [21000, 32000, 28000])
save_collage("comparison.json", [a, b], columns=2, captions=["测量一", "测量二"])
```

| 选项 | 用法 |
|---|---|
| path | 以 .json 结尾的新文件。已有文件会被保留，需另选文件名 |
| axes | 1 至 26 个来自不同 Figure 的可见直角坐标轴，按阅读顺序放置。记录选中的轴框，保留该页所有可见内容 |
| columns | 1 至 8 列，最多 8 行。末行多余位置留空。默认 2 列、页面 180 × 136 mm，可在工作台调整 |
| captions | 可选。每图一条单行标题，最多 60 个 UTF-16 单元。实际宽度在工作台检查 |
| mode | width 等宽、height 等高、text 参考字等高、off 仅记录标定 |
| text_px | 可选。按图依次传入同一个字符的实测墨迹高度，单位为当前整图像素。选择 text 时每一项都要填写。没有测量值可在工作台中补测 |

## 使用边界

- 使用 Agg 在 Figure 当前 DPI 下绘制完整画布。不会自动紧裁。读取同一次渲染的轴框，按 PNG 高度将原点从左下角换算为左上角。渲染后恢复原画布，Matplotlib 的自动布局仍可能在绘制时调整轴位置。
- 选中轴的含文字边界若超出画布超过 1 个像素，Python 会发出警告，标记面板、方向和估算的越界量。工程仍然生成。请回到源图加大留白，再用新文件名保存。该检查不能覆盖全部自定义 Artist、其他轴、被禁用布局计算的对象或图中遮挡关系。
- 不支持极坐标、3D、关闭的轴或同一 Figure 内分拆多个独立面板。子图、旁轴、图例、注释等会一起出现在整页图中。请检查输出，勿把包含完整图像的工程误当成空白模板。
- PNG 合计最多 32 MiB 和 9600 万像素。单图最多 3200 万像素、单边 16384 像素。示例测量方法只适用于白底且数字 0 独立的特定刻度，请勿直接套用于其他版式。
