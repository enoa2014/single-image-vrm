# 南湖公园 · Blender 离线原型

本仓库的第一个原型：按[「一张图 + 3D 角色」的视频](https://x.com/ivy432hz/status/2106632008118182293)的做法，在 Blender 里把 VRM 角色合成进一张南湖公园步道图，渲染成视频 [`nanhu_walk.mp4`](nanhu_walk.mp4)。实时交互版见仓库根目录。

## 做法
1. **背景**：用 Codex 生成的南湖公园湖边步道图 `nanhu_bg.png`（1672×941）。
2. **反推相机**：`vp_manual.py` 用 4 条手描的路沿、栏杆线求消失点 (870, 436)；假定 35mm 镜头、相机高 1.5 m（用栏杆高度验算），得到低头 1.2°、左偏 1.2°。近中远三处量出的步道宽 3.8–3.9 m，说明对得上。
3. **角色**：VRM 官方示例 Seed-san（VRM Public License 1.0）。
4. **走路**：没有动作数据，用三角函数做程序化步态，按支撑腿角度算髋高，脚贴地误差 1 cm 以内。
5. **合成**：Cycles 渲染透明背景，地面和路沿用 Shadow Catcher 接影子，`comp.py` 叠回原图。

## 运行
需要按根目录说明开启 Claude 专用的 Blender 实例（MCP 插件监听 9877 端口）。

```bash
cd nanhu_proto
for s in step1_import step2_setup step3_scene step4_walk step6_fix step7_mat step8_save; do python3 bl.py $s.py; done
# 用后台 Blender 渲染全部帧，再合成成视频
/Applications/Blender.app/Contents/MacOS/Blender -b nanhu_walk.blend -a
./finish.sh
```

`step5_test.py` 只渲染 4 帧用于检查；脚本里的 `__DIR__` 由 `bl.py` 换成本目录的绝对路径。
