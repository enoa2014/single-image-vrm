[English](README.md) | **简体中文**

# 单图院子 · VRM 原型

> **在线可玩 Demo**：[https://enoa2014.github.io/single-image-vrm/](https://enoa2014.github.io/single-image-vrm/)（默认 MoGe-2 自动标定；[切换手工标定版](https://enoa2014.github.io/single-image-vrm/?scene=hand)）

| 单图实时 3D VRM 互动 | 按 `G` 查看 MoGe-2 深度网格、可走区域与座位点 |
|---|---|
| ![单图院子 VRM 实机运行](docs/preview-demo.jpg) | ![MoGe-2 深度网格叠加](docs/preview-depth-mesh.jpg) |

背景只是一张 2D 图，角色是 3D 的 VRM 模型，可以用键盘和鼠标实时操作。灵感来自
[@de_nier_ai 的演示](https://x.com/de_nier_ai/status/2107115975850274961)：一张教室图 + 看不见的代理几何体 + 导航网格。

## 运行

```bash
npm install
npm run dev        # http://127.0.0.1:5180
npm run build      # 输出到 dist/
```

左上角可以切换场景：

- `/?scene=yard`（默认）：MoGe-2 自动标定，几何全部来自一张图，见下面「自动标定场景包」。
- `/?scene=hand`：手工标定，用手量的盒子和柱体做代理几何，见「原理」。

## 操作

| 按键 | 作用 |
|---|---|
| `WASD` / 方向键 | 走（按住 `Shift` 跑） |
| 鼠标点地面 | 寻路走过去 |
| 鼠标点树池 / 树干 | 走过去坐下 |
| `E` / 空格 | 在树池边坐下、站起来 |
| `T` | 白天 / 傍晚 |
| `C` | 镜头跟随 / 固定镜头 |
| `P` | 像素化（角色和背景按半分辨率渲染再放大） |
| `G` | 显示代理几何（自动标定时是深度网格）、可走区域、能坐的位置（黄点）、地平线 |
| `H` | 隐藏说明 |

## 原理

### 相机反推（`src/calib.js`）
- 像素画的竖线都是竖直的，所以相机**不俯仰**，地平线不在画面正中是靠"镜头平移"（主点下移）做到的。
- 用已知大小的东西联立：近处门柱按 2.5 m、远处楼门 2.1 m、自行车 1 m，解出**相机高 1.5 m、地平线 y = 448**。
  验算：二楼阳台底面在视线上方（画里看得到底面），一楼窗台在视线下方。
- 焦距 1800 像素（水平视角约 42°）：让树池画出来接近正圆，院子纵深约 24 m。
- 结果：门柱高 2.56 m、树池高 0.46 m（正好是能坐的高度），都合理。

### 镜头只转不移（`src/view.js`）
相机位置永远不动，"跟随"只是在原图上**裁切 + 放大**（等价于转动和推拉镜头）。
三维部分用 `camera.setViewOffset` 渲染同一块画幅，背景显示同一块区域，两者严格对齐，没有视差问题。
代价是不能平移，拉近时用的是原图局部，所以放大倍数受原图分辨率限制（现在最多 1.45 倍）。

### 代理几何（`src/layout.js`、`src/proxies.js`）
- 树池（椭圆柱）、树干（圆台）、两根门柱、铁门、车棚、三轮车、晾衣架，全部按图上像素位置换算成米。
- 每个代理体有三份：只写深度的**遮挡体**（角色走到后面会被挡住）、`ShadowMaterial` **影子接收面**、`G` 键显示的**线框**。

### 导航（`src/nav.js`）
地面按 0.1 m 划格子，标出能走的格子（画面边缘、障碍按角色半径膨胀），A* 寻路后拉直路径。键盘移动也用同一张格子图做碰撞，碰到障碍会贴边滑过去。

### 动作（`src/retarget.js`、`src/character.js`）
- 动作来自 Quaternius 通用动作库（Rigify 骨骼，T-pose 绑定，面朝 +Z）。加载时把每根骨骼"相对 T-pose 的旋转差"转到 VRM 的标准化骨骼上，和 three-vrm 官方 Mixamo 示例同一个做法。
- 走、跑按速度混合；步速从动作数据里量出来（走路着地脚后移速度 1.04 m/s），按角色和动作库人体的髋高比例缩放，脚不打滑。
- 坐下：在动作数据里量出坐好后髋往后挪 0.33 m、往下 0.34 m，据此算出站位，让髋落在树池边沿往里 12 cm。

### 光照（`src/lighting.js`）
- 白天：太阳从左后上方照来；傍晚：夕阳从左边低低地照过来，颜色偏橙。
- 读取背景图上角色脚下的亮度：踩进画里的阴影（车棚影子、傍晚的树荫）时，角色身上的阳光跟着变弱。

## 自动标定场景包（`tools/moge_scene.py`）

手工标定要一张图一张图地量。这里换成 [MoGe-2](https://github.com/microsoft/MoGe)（MIT）：
从一张图估出每个像素的米制三维坐标和焦距，其余都自动算。

1. **地面**：取法线朝上的点做 RANSAC 拟合平面，得到相机高度、俯仰、侧倾和地平线。
2. **尺度**：模型自己估的尺度会差 10%～20%，用 `--cam-height` 指定相机离地高度来统一缩放。不指定就用模型的尺度。
3. **可走区域**：地面按 0.1 m 划格子。一个格子要算"能走"，得同时满足：
   - 画面里看得见这块地；
   - 0.12～2 m 高度内没有东西挡着。
   满足后再往里收一个身体半径（0.25 m），最后只留连通的最大一块。
4. **能坐的位置**：离地 0.3～0.7 m、朝上的平面（树池沿、台阶、矮墙）。只保留外侧有能走的地的边沿点，每个点带朝外的方向。
5. **深度网格**：网页里把逐像素深度铺成一张网格，当作自动生成的代理几何，有三个用途：
   - 遮挡：角色走到树干、门柱、晾衣架后面会被挡住；
   - 接收影子；
   - 点击判断：点的是地还是东西。
   深度跳变超过 3% 的地方断开，免得前后两层之间拉出"橡皮墙"。

```bash
# 只装一次。MoGe 主分支已是 MoGe-3（依赖 Triton，不支持 macOS），所以固定到 MoGe-2 时期的提交
uv tool install --python 3.12 "moge @ git+https://github.com/microsoft/MoGe.git@07444410f1e3"

# 生成场景包：名字、用来算几何的图，同机位的其他背景用 --extra 带上
PYTORCH_ENABLE_MPS_FALLBACK=1 ~/.local/share/uv/tools/moge/bin/python tools/moge_scene.py \
    yard public/assets/bg/yard_day.jpg --extra dusk=public/assets/bg/yard_dusk.jpg \
    --cam-height 1.5 --title "院子（自动标定）"
```

第一次运行会下载权重 `Ruicheng/moge-2-vitl-normal`（1.3 GB）。在 M1 Max 上每张图要 1.4～3.3 秒。

生成的文件在 `public/assets/scenes/<名字>/`，同时会登记到 `public/assets/scenes/index.json`，网页用 `/?scene=<名字>` 打开：

| 文件 | 内容 |
|---|---|
| `scene.json` | 相机（焦距、主点、高度、旋转）、尺度、可走格子的范围、能坐的位置、出生点 |
| `geometry.bin` | 逐像素深度（float16）+ 分类（uint8：0 无效 / 1 地面 / 2 物体） |
| `walk.png` | 可走格子（白 = 能走） |
| `day.jpg` 等 | 背景图 |

网页这边对应 `src/depthScene.js`（读场景包、建深度网格）。手工模式和自动模式共用下面几块：

- `src/calib.js` 的 `makeCalib`：相机；
- `src/nav.js` 的 `NavGrid`：寻路；
- `Character`：座位只需要提供 `nearest(x, z)`。

`tools/moge_probe.py` 是对照实验，把自动结果和上面的手工标定比较，输出到 `experiments/moge2/`（不入库）。
院子这张图上两者的对比：

- 焦距：1761 和 1800，差 2%；
- 地平线：458 和 448；
- 物体尺寸：统一相机高度后在 ±10% 以内；
- 可走区域：重合度（IoU）0.75。

## 素材与许可

| 素材 | 来源 | 许可 |
|---|---|---|
| 代码 | 本仓库原创实现 | MIT License |
| 角色 `pixiv_girl.vrm` | [VRM 官方示例 VRM1_Constraint_Twist_Sample](https://github.com/vrm-c/vrm-specification/tree/master/samples/VRM1_Constraint_Twist_Sample)，© 2022 pixiv Inc. | [VRM Public License 1.0](https://vrm.dev/licenses/1.0/)：任何人可用、可商用、可改、可再分发，不需署名 |
| 动作 `ual_standard.glb` | [Quaternius · Universal Animation Library（标准版）](https://quaternius.com/packs/universalanimationlibrary.html) | CC0 |
| 背景 `yard_day.jpg` / `yard_dusk.jpg` | 作者自有像素场景原图 | 随本原型展示使用 |

## 已知限制
- 自动标定：
  - 尺度只能靠一个已知量（相机高度）来定；
  - 被挡住看不见的地（树干后面）算作不能走；
  - 距离都按真实米数算，画面上看着贴着树池，实际可能还差 1 m 多，要走近才会提示「E 坐下」。
- 手工标定：代理几何是手量的，边缘不完全贴合画面（尤其树干的板根、垂下来的气根）。
- 可走范围有限：角色不能走进车棚下面、楼前和铁门外。
- 原图只有 1376×768，镜头拉近会糊；像素化模式能遮一些。
