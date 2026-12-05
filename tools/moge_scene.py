#!/usr/bin/env python3
"""MoGe-2 → 单图场景包，网页原型用 ?scene=<名字> 直接加载。

  PYTORCH_ENABLE_MPS_FALLBACK=1 ~/.local/share/uv/tools/moge/bin/python tools/moge_scene.py \
      yard public/assets/bg/yard_day.jpg --extra dusk=public/assets/bg/yard_dusk.jpg --cam-height 1.5 --title 院子

第一张图用来算几何；--extra 是同一机位的其他版本（比如傍晚），只当背景用。
--cam-height 按给定的相机离地高度统一缩放；不给就用模型自己估的尺度（同一场景两张图之间差约 10%）。

输出 public/assets/scenes/<名字>/：
  scene.json    相机（焦距、主点、相机高、相机→世界旋转）、尺度、可走格子范围、能坐的边沿、出生点
  geometry.bin  每个像素沿光轴的深度（float16，米；地面像素换成拟合平面上的深度）
                + 类别（uint8：0 无效/天空，1 地面，2 物体），都是逐行从左上角开始
  walk.png      可走格子（白 = 能走），0.1 m 一格；第 0 行离相机最近，第 0 列在最左
  <背景名>.jpg  背景图
并更新 public/assets/scenes/index.json（场景列表）。

世界坐标和原型一致：Y 朝上，地面 y = 0，相机在 (0, 相机高, 0)，-Z 是"往画里走"。
"""
import argparse, json, math, shutil, time
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
import torch

CELL = 0.1            # 导航格子边长（米）
RADIUS = 0.25         # 角色占地半径
OBST_Y = (0.12, 2.0)  # 离地这个高度范围里有东西 = 障碍（更高的树冠、屋檐不挡路）
SEAT_Y = (0.3, 0.7)   # 能坐的面：朝上、离地 0.3–0.7 m
MAX_DEPTH = 60.0      # 导航只算到这么远
MAX_SIDE = 40.0


def log(msg):
    print(msg, flush=True)


# ---------------------------------------------------------------- 模型
def load_model():
    from moge.model.v2 import MoGeModel
    dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
    model = MoGeModel.from_pretrained('Ruicheng/moge-2-vitl-normal').to(dev).eval()
    return model, dev


def infer(model, dev, rgb, tokens=2500):
    t = torch.tensor(rgb / 255.0, dtype=torch.float32, device=dev).permute(2, 0, 1)
    t0 = time.time()
    with torch.no_grad():
        out = model.infer(t, num_tokens=tokens, use_fp16=False)   # MPS 不支持 fp16 autocast
    return {k: v.float().cpu().numpy() for k, v in out.items()}, time.time() - t0


# ---------------------------------------------------------------- 地面
def fit_ground(P, N, valid, rng):
    """在法线朝上的点里用 RANSAC 找最大的平面，返回 (up, d)：up·p + d = 0，d = 相机离地高度。"""
    up_guess = np.array([0, -1, 0], np.float32)          # OpenCV 相机坐标：y 朝下
    cand = valid & (np.abs(N @ up_guess) > math.cos(math.radians(25)))
    pts = P[cand]
    if len(pts) < 1000:
        raise SystemExit('画面里找不到足够的地面')
    if len(pts) > 200_000:
        pts = pts[rng.choice(len(pts), 200_000, replace=False)]
    best, best_n = None, -1
    for _ in range(1500):
        a, b, c = pts[rng.choice(len(pts), 3, replace=False)]
        n = np.cross(b - a, c - a)
        if np.linalg.norm(n) < 1e-9:
            continue
        n /= np.linalg.norm(n)
        if abs(n @ up_guess) < math.cos(math.radians(30)):
            continue
        d = -n @ a
        inl = np.abs(pts @ n + d) < 0.03 + 0.004 * pts[:, 2]   # 远处深度噪声大，阈值跟着放宽
        if inl.sum() > best_n:
            best, best_n = inl, inl.sum()
    q = pts[best]
    c = q.mean(0)
    n = np.linalg.eigh(np.cov((q - c).T))[1][:, 0]       # 最小特征值方向 = 平面法线
    d = -n @ c
    if d < 0:
        n, d = -n, -d
    return n.astype(np.float64), float(d), int(best_n), len(pts)


def analyze(out, rng, cam_height=None):
    """点云 → 地面坐标系：X 向右、Y 离地高、D 向前（原点在相机脚下）。"""
    P, N = out['points'], out['normal']
    mask = out['mask'] > 0.5
    H, W = mask.shape
    K = out['intrinsics']
    fx, fy, cx, cy = K[0, 0] * W, K[1, 1] * H, K[0, 2] * W, K[1, 2] * H
    valid = mask & np.isfinite(P).all(-1)
    up, d, n_inl, n_cand = fit_ground(P, N, valid, rng)
    raw_height, scale = d, 1.0
    if cam_height:                                         # 用已知的相机高度定尺度，形状不变
        scale = cam_height / d
        P, d = P * scale, cam_height
    fwd = np.array([0, 0, 1.0]) - up[2] * up
    fwd /= np.linalg.norm(fwd)
    right = np.cross(fwd, up)
    Y, X, D = P @ up + d, P @ right, P @ fwd
    up_dot = np.abs(N @ up)
    ground_tol = 0.06 + 0.004 * D
    ground = valid & (np.abs(Y) < ground_tol) & (up_dot > math.cos(math.radians(20)))
    # 物体脚下和地面相接的一圈，模型的法线被抹平了，判"看得见的地面"时只看高度
    ground_loose = valid & (np.abs(Y) < ground_tol + 0.02)

    uu, vv = np.meshgrid(np.arange(W) + 0.5, np.arange(H) + 0.5)
    rays = np.stack([(uu - cx) / fx, (vv - cy) / fy, np.ones_like(uu)], -1)
    den = rays @ up
    below = den < -1e-6
    t = np.where(below, -d / np.where(below, den, -1), np.nan)   # 视线落到地面时沿光轴的深度
    G = rays * t[..., None]

    def horizon_v(u):
        return cy - fy * (up[2] + up[0] * (u - cx) / fx) / up[1]

    return SimpleNamespace(
        P=P, N=N, valid=valid, W=W, H=H, fx=fx, fy=fy, cx=cx, cy=cy, K=K,
        up=up, d=d, fwd=fwd, right=right, X=X, Y=Y, D=D, up_dot=up_dot, ground=ground, ground_loose=ground_loose,
        plane_depth=t, gX=G @ right, gD=G @ fwd, horizon_v=horizon_v,
        raw_height=raw_height, scale=scale, ground_fit=(n_inl, n_cand),
        pitch=math.degrees(math.asin(-up[2])), roll=math.degrees(math.asin(up[0])),
    )


# ---------------------------------------------------------------- 可走区域
def walk_grid(g):
    gx, gd = g.X[g.ground], g.D[g.ground]
    X0 = max(-MAX_SIDE, math.floor(np.percentile(gx, 0.5)) - 1.0)
    X1 = min(MAX_SIDE, math.ceil(np.percentile(gx, 99.5)) + 1.0)
    D0, D1 = 0.0, min(MAX_DEPTH, math.ceil(np.percentile(gd, 99.5)) + 1.0)
    nx, nd = int(round((X1 - X0) / CELL)), int(round((D1 - D0) / CELL))

    def scatter(sel):
        ix = np.floor((g.X[sel] - X0) / CELL).astype(int)
        jd = np.floor((g.D[sel] - D0) / CELL).astype(int)
        keep = (ix >= 0) & (ix < nx) & (jd >= 0) & (jd < nd)
        cnt = np.zeros((nd, nx), np.int32)
        np.add.at(cnt, (jd[keep], ix[keep]), 1)
        return cnt, (jd[keep], ix[keep], sel)

    obst = scatter(g.valid & (g.Y > OBST_Y[0]) & (g.Y < OBST_Y[1]))[0] >= 2
    # 地面"看得见"：格子中心投回画面，那个像素是地面、而且 3D 点就在格子附近（没被挡住）
    GX, GD = np.meshgrid(X0 + (np.arange(nx) + 0.5) * CELL, D0 + (np.arange(nd) + 0.5) * CELL)
    C = -g.d * g.up + GX[..., None] * g.right + GD[..., None] * g.fwd
    z = C[..., 2]
    pu = g.fx * C[..., 0] / np.maximum(z, 1e-6) + g.cx
    pv = g.fy * C[..., 1] / np.maximum(z, 1e-6) + g.cy
    inside = (z > 0.1) & (pu >= 0) & (pu < g.W) & (pv >= 0) & (pv < g.H - 2)
    pui, pvi = np.clip(pu, 0, g.W - 1).astype(int), np.clip(pv, 0, g.H - 1).astype(int)
    gap = np.linalg.norm(g.P[pvi, pui] - C, axis=-1)
    seen = inside & g.ground_loose[pvi, pui] & (gap < 0.3 + 0.02 * GD)
    seen = cv2.morphologyEx(seen.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)).astype(bool)

    r = int(round(RADIUS / CELL))
    disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    walk = cv2.erode(seen.astype(np.uint8), disk).astype(bool) & ~cv2.dilate(obst.astype(np.uint8), disk).astype(bool)
    # 只留最大的一块，免得点到孤岛上走不过去
    n, lab, stats, _ = cv2.connectedComponentsWithStats(walk.astype(np.uint8), connectivity=8)
    if n > 1:
        walk = lab == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    return SimpleNamespace(seen=seen, obst=obst, walk=walk, x0=X0, x1=X1, d0=D0, d1=D1, nx=nx, nd=nd)


def seats(g, grid):
    """能坐的边沿：朝上、离地 0.3–0.7 m 的面，朝着看得见的地面的那一圈。返回世界坐标的点、朝外法线和椅面高度。"""
    # 椅面边沿的法线常被模型抹圆，放宽到 40°；竖直的侧面法线几乎水平，不会混进来
    sel = g.valid & ~g.ground & (g.up_dot > math.cos(math.radians(40))) & (g.Y > SEAT_Y[0]) & (g.Y < SEAT_Y[1])
    ix = np.floor((g.X[sel] - grid.x0) / CELL).astype(int)
    jd = np.floor((g.D[sel] - grid.d0) / CELL).astype(int)
    keep = (ix >= 0) & (ix < grid.nx) & (jd >= 0) & (jd < grid.nd)
    cnt = np.zeros((grid.nd, grid.nx), np.int32)
    hsum = np.zeros((grid.nd, grid.nx))
    np.add.at(cnt, (jd[keep], ix[keep]), 1)
    np.add.at(hsum, (jd[keep], ix[keep]), g.Y[sel][keep])
    seat = cv2.morphologyEx((cnt >= 2).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(seat, connectivity=8)
    big = np.isin(lab, [k for k in range(1, n) if stats[k, cv2.CC_STAT_AREA] >= 6])
    # 朝外的方向：到座面距离场的梯度（先模糊一下，边沿上的方向才平顺）
    dist = cv2.GaussianBlur(cv2.distanceTransform((~big).astype(np.uint8), cv2.DIST_L2, 3), (0, 0), 1.5)
    gx, gd = cv2.Sobel(dist, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(dist, cv2.CV_32F, 0, 1, ksize=3)
    boundary = big & cv2.dilate((~big).astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)

    def cell_ok(mask, x, dd):
        i, j = int((x - grid.x0) / CELL), int((dd - grid.d0) / CELL)
        return 0 <= i < grid.nx and 0 <= j < grid.nd and mask[j, i]

    out = []
    for j, i in zip(*np.nonzero(boundary)):
        ln = math.hypot(gx[j, i], gd[j, i])
        if ln < 1e-3:
            continue
        nx_, nd_ = gx[j, i] / ln, gd[j, i] / ln
        x, dd = grid.x0 + (i + 0.5) * CELL, grid.d0 + (j + 0.5) * CELL
        # 朝外 0.2–0.8 m 内要有看得见的地面，0.4–1.0 m 内要有能走的地方（人从那里走过来）
        if not any(cell_ok(grid.seen, x + nx_ * t, dd + nd_ * t) for t in np.arange(0.2, 0.81, 0.1)):
            continue
        if not any(cell_ok(grid.walk, x + nx_ * t, dd + nd_ * t) for t in np.arange(0.4, 1.01, 0.1)):
            continue
        comp = lab == lab[j, i]
        h = float(hsum[comp].sum() / max(cnt[comp].sum(), 1))
        out.append((x, dd, nx_, nd_, h))
    # 稀疏一下：边沿上每 0.15 m 留一个点
    kept = []
    for p in out:
        if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 > 0.15 ** 2 for q in kept):
            kept.append(p)
    return [{'x': round(float(x), 3), 'z': round(float(-dd), 3), 'nx': round(float(nx_), 3), 'nz': round(float(-nd_), 3),
             'h': round(float(h), 3)} for x, dd, nx_, nd_, h in kept]


def start_point(g, grid):
    """出生点：画面下方正中那块地附近能走的格子。"""
    u, v = g.W // 2, int(g.H * 0.85)
    tx, td = g.gX[v, u], g.gD[v, u]
    J, I = np.nonzero(grid.walk)
    if not len(J):
        raise SystemExit('没有能走的地方')
    xs, ds = grid.x0 + (I + 0.5) * CELL, grid.d0 + (J + 0.5) * CELL
    k = int(np.argmin((xs - tx) ** 2 + (ds - td) ** 2))
    return {'x': round(float(xs[k]), 2), 'z': round(float(-ds[k]), 2)}


# ---------------------------------------------------------------- 导出
def export(name, title, g, grid, seat_list, images, out_root, extra_info):
    out = out_root / name
    out.mkdir(parents=True, exist_ok=True)
    depth = np.where(g.ground, g.plane_depth, np.where(g.valid, g.P[..., 2], 0)).astype('<f2')
    cls = np.where(g.ground, 1, np.where(g.valid, 2, 0)).astype(np.uint8)
    with open(out / 'geometry.bin', 'wb') as f:
        f.write(depth.tobytes())
        f.write(cls.tobytes())
    cv2.imwrite(str(out / 'walk.png'), (grid.walk * 255).astype(np.uint8))
    bgs = {}
    for key, src in images.items():
        dst = out / f'{key}{Path(src).suffix.lower()}'
        shutil.copyfile(src, dst)
        bgs[key] = dst.name
    R = np.stack([g.right, g.up, -g.fwd])                 # OpenCV 相机坐标 → 世界坐标（世界 = R·p + (0, 相机高, 0)）
    scene = {
        'name': name, 'title': title, 'source': 'MoGe-2 (Ruicheng/moge-2-vitl-normal)',
        'image': {'w': g.W, 'h': g.H}, 'backgrounds': bgs,
        'camera': {
            'fx': round(float(g.fx), 2), 'fy': round(float(g.fy), 2), 'cx': round(float(g.cx), 2), 'cy': round(float(g.cy), 2),
            'height': round(g.d, 4), 'rotation': [round(float(v), 6) for v in R.ravel()],
            'pitchDeg': round(g.pitch, 2), 'rollDeg': round(g.roll, 2),
            'hfovDeg': round(math.degrees(2 * math.atan(g.W / 2 / g.fx)), 2),
            'horizonV': round(float(g.horizon_v(g.W / 2)), 1),
        },
        'scale': {'applied': round(g.scale, 4), 'modelHeight': round(g.raw_height, 3), **extra_info},
        'geometry': {'file': 'geometry.bin', 'depth': 'float16', 'classes': 'uint8'},
        'nav': {'file': 'walk.png', 'cell': CELL, 'x0': grid.x0, 'x1': grid.x1, 'd0': grid.d0, 'd1': grid.d1},
        'seats': seat_list,
        'start': start_point(g, grid),
    }
    (out / 'scene.json').write_text(json.dumps(scene, ensure_ascii=False, indent=1))
    idx_path = out_root / 'index.json'
    idx = json.loads(idx_path.read_text()) if idx_path.exists() else []
    idx = [s for s in idx if s['name'] != name] + [{'name': name, 'title': title}]
    idx_path.write_text(json.dumps(idx, ensure_ascii=False, indent=1))
    return scene


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('name', help='场景名（英文、数字、下划线），网页用 ?scene=<名字> 打开')
    ap.add_argument('image', help='用来算几何的那张图')
    ap.add_argument('--key', default='day', help='这张图作为背景时的名字（day / dusk …）')
    ap.add_argument('--extra', action='append', default=[], help='同一机位的其他背景，写成 名字=路径')
    ap.add_argument('--title', help='显示用的标题')
    ap.add_argument('--cam-height', type=float, help='相机离地高度（米），用它定尺度')
    ap.add_argument('--tokens', type=int, default=2500)
    ap.add_argument('-o', '--out', default='public/assets/scenes')
    a = ap.parse_args()

    rgb = cv2.cvtColor(cv2.imread(a.image), cv2.COLOR_BGR2RGB)
    model, dev = load_model()
    out, secs = infer(model, dev, rgb, a.tokens)
    log(f'推理 {secs:.1f} s（{dev}）')
    g = analyze(out, np.random.default_rng(0), a.cam_height)
    log(f'相机：焦距 {g.fx:.0f} px，离地 {g.d:.2f} m（模型原值 {g.raw_height:.2f} m），俯仰 {g.pitch:+.1f}°，地平线 y={g.horizon_v(g.W / 2):.0f}')
    grid = walk_grid(g)
    log(f'可走：{grid.walk.sum() * CELL * CELL:.0f} m²')
    seat_list = seats(g, grid)
    log(f'能坐的边沿：{len(seat_list)} 个点')
    images = {a.key: a.image, **dict(e.split('=', 1) for e in a.extra)}
    info = {'anchor': f'cam-height {a.cam_height}'} if a.cam_height else {'anchor': 'model'}
    export(a.name, a.title or a.name, g, grid, seat_list, images, Path(a.out), info)
    log(f'已写入 {Path(a.out) / a.name}')


if __name__ == '__main__':
    main()
