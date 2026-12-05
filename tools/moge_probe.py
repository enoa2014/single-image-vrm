#!/usr/bin/env python3
"""用 MoGe-2 从一张背景图自动反推相机、地面和可走区域，并和手工标定（src/calib.js、src/layout.js）对照。

核心计算（模型、地面拟合、可走格子）在 moge_scene.py，这里只做对照和出图。
用法（MoGe 用 uv tool 全局安装，见 README）：
  PYTORCH_ENABLE_MPS_FALLBACK=1 ~/.local/share/uv/tools/moge/bin/python tools/moge_probe.py \
      public/assets/bg/yard_day.jpg public/assets/bg/yard_dusk.jpg -o experiments/moge2

每张图输出到 <输出目录>/<图名>/：
  depth.png        深度（越亮越近）
  height.png       离拟合地面的高度（灰 = 地面，蓝→红 = 0→3 m）
  walk_compare.jpg 可走区域对照：绿 = 两边都能走，黄 = 只有自动的能走，蓝 = 只有手工的能走
  floorplan.png    俯视图：自动算出的地面/障碍/可走格子，叠上手工代理几何的轮廓
  geometry.npz     点云、法线、遮罩、内参、地面平面（float16/32），后续接进网页用
  report.json      数值结果
加 --cam-height 1.5 时，先按相机离地 1.5 m 统一缩放（输出目录名带 _h1.5），用来单独比较形状。
"""
import argparse, json, math
from pathlib import Path

import cv2
import numpy as np

from moge_scene import CELL, log, load_model, infer, analyze, walk_grid

# ---------------------------------------------------------------- 手工标定（照抄 src/calib.js、src/layout.js、src/nav.js）
HAND = {'f': 1800, 'cx': 688, 'cy': 448, 'height': 1.5}
PLANTER = dict(cx=2.0, cz=-13.99, rx=1.47, rz=1.13)
BOXES = {   # [xmin, xmax, zmin, zmax]
    'pillarL': [-5.3, -4.42, -13.44, -12.74], 'pillarR': [3.2, 4.01, -13.5, -12.74],
    'gate': [4.01, 9.5, -13.8, -13.6], 'shed': [-12, -6.75, -30, -24.1],
    'tricycle': [-6.9, -5.5, -23, -19], 'rack': [-1.2, 1.2, -28.4, -27.6],
}
EXTRA = [[-40, -4.42, -13.6, -12.6], [3.3, 40, -40, -12.6]]
WALK = dict(minDepth=8.9, maxDepth=27.2, edgeMargin=0.35, radius=0.25)


def hand_ground(u, v):
    """原图像素 → 手工标定下的地面点 (x, 深度)；地平线以上为 nan。"""
    dv = v - HAND['cy']
    depth = np.where(dv > 0.5, HAND['f'] * HAND['height'] / np.maximum(dv, 1e-6), np.nan)
    return (u - HAND['cx']) * depth / HAND['f'], depth


def hand_walkable(x, d):
    z, r = -d, WALK['radius']
    ok = (d >= WALK['minDepth']) & (d <= WALK['maxDepth'])
    ok &= np.abs(x) <= HAND['cx'] * d / HAND['f'] - WALK['edgeMargin']
    p = PLANTER
    ok &= ((x - p['cx']) / (p['rx'] + r)) ** 2 + ((z - p['cz']) / (p['rz'] + r)) ** 2 > 1
    for x0, x1, z0, z1 in [*BOXES.values(), *EXTRA]:
        ok &= ~((x > x0 - r) & (x < x1 + r) & (z > z0 - r) & (z < z1 + r))
    return ok & np.isfinite(d)


# ---------------------------------------------------------------- 主流程
def probe(model, dev, img_path, out_dir, rng, tokens, cam_height=None):
    bgr = cv2.imread(str(img_path))
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    out, secs = infer(model, dev, rgb, tokens)
    log(f'{img_path.name}: 推理 {secs:.1f} s')
    g = analyze(out, rng, cam_height)
    P, N, valid, W, H, K = g.P, g.N, g.valid, g.W, g.H, g.K
    fx, fy, cx, cy, up, d = g.fx, g.fy, g.cx, g.cy, g.up, g.d
    Y, D, ground_px, horizon_v = g.Y, g.D, g.ground, g.horizon_v
    raw_height, scale, pitch, roll = g.raw_height, g.scale, g.pitch, g.roll
    n_inl, n_cand = g.ground_fit
    mask = out['mask'] > 0.5
    grid = walk_grid(g)
    seen, obst, walk, nx, nd = grid.seen, grid.obst, grid.walk, grid.nx, grid.nd
    X0, D0, D1 = grid.x0, grid.d0, grid.d1
    uu, vv = np.meshgrid(np.arange(W) + 0.5, np.arange(H) + 0.5)
    gX, gD = g.gX, g.gD

    def cell_lookup(grid, gx, gd):
        i = np.floor((gx - X0) / CELL); j = np.floor((gd - D0) / CELL)
        ok = np.isfinite(i) & (i >= 0) & (i < nx) & (j >= 0) & (j < nd)
        res = np.zeros(gx.shape, bool)
        res[ok] = grid[j[ok].astype(int), i[ok].astype(int)]
        return res

    log('可走区域完成')
    auto_walk_px = cell_lookup(walk, gX, gD)
    hx, hd = hand_ground(uu, vv)
    hand_walk_px = hand_walkable(hx, hd)
    inter = (auto_walk_px & hand_walk_px).sum(); union = (auto_walk_px | hand_walk_px).sum()

    # ---- 对照测量
    def patch(A, u0, u1, v0, v1, stat=np.median):
        m = valid[v0:v1, u0:u1]
        return float(stat(A[v0:v1, u0:u1][m])) if m.any() else float('nan')

    rows = []
    for v in (560, 600, 650, 700, 750):
        moge_d = patch(D, 680, 697, v - 2, v + 3)
        hand_d = HAND['f'] * HAND['height'] / (v - HAND['cy'])
        rows.append({'v': v, 'moge_m': round(moge_d, 2), 'hand_m': round(hand_d, 2), 'ratio': round(moge_d / hand_d, 3)})
    g_ok = ground_px & hand_walk_px
    ratio_all = float(np.median(D[g_ok] / hd[g_ok])) if g_ok.any() else float('nan')

    def dist3(a, b):
        pa = np.median(P[a[1] - 1:a[1] + 2, a[0] - 1:a[0] + 2].reshape(-1, 3), 0)
        pb = np.median(P[b[1] - 1:b[1] + 2, b[0] - 1:b[0] + 2].reshape(-1, 3), 0)
        return float(np.linalg.norm(pa - pb))

    planter_col = Y[570:650, 770:800][valid[570:650, 770:800]]
    measures = {
        '右门柱高（柱帽顶离地）': {'moge_m': round(patch(Y, 1170, 1225, 300, 310), 2), 'hand_m': 2.56},
        '树池高（左段顶面离地）': {'moge_m': round(float(np.percentile(planter_col[planter_col > 0.05], 90)), 2) if (planter_col > 0.05).any() else None, 'hand_m': 0.46},
        '一楼左门高（门框上下沿的三维距离）': {'moge_m': round(dist3((368, 432), (368, 508)), 2), 'hand_m': 2.1},
        '自行车高（把手离地）': {'moge_m': round(patch(Y, 282, 298, 478, 484), 2), 'hand_m': 1.0},
        '晾衣架脚到相机的前向距离': {'moge_m': round(patch(D, 680, 700, 538, 544), 2), 'hand_m': round(HAND['f'] * HAND['height'] / (541 - HAND['cy']), 2)},
        '楼脚到相机的前向距离': {'moge_m': round(patch(D, 450, 520, 516, 522), 2), 'hand_m': round(HAND['f'] * HAND['height'] / (519 - HAND['cy']), 2)},
    }

    report = {
        'image': str(img_path), 'size': [W, H], 'device': dev, 'tokens': tokens, 'infer_seconds': round(secs, 1),
        'camera': {
            'focal_px': round(float(fx), 1), 'focal_py': round(float(fy), 1), 'hand_focal_px': HAND['f'],
            'hfov_deg': round(math.degrees(2 * math.atan(W / 2 / fx)), 1),
            'hand_hfov_deg': round(math.degrees(2 * math.atan(W / 2 / HAND['f'])), 1),
            'principal_point': [round(float(cx), 1), round(float(cy), 1)],
            'height_m': round(raw_height, 3), 'hand_height_m': HAND['height'],
            'scale_applied': round(scale, 4),
            'pitch_down_deg': round(pitch, 2), 'roll_deg': round(roll, 2),
            'horizon_v': {'left': round(horizon_v(0), 1), 'center': round(horizon_v(W / 2), 1), 'right': round(horizon_v(W), 1)},
            'hand_horizon_v': HAND['cy'],
        },
        'ground_fit': {'inliers': n_inl, 'candidates': n_cand},
        'ground_depth_center_column': rows,
        'ground_scale_ratio_median': round(ratio_all, 3),
        'measures': measures,
        'walkable': {
            'auto_m2': round(float(walk.sum()) * CELL * CELL, 1),
            'hand_pixels': int(hand_walk_px.sum()), 'auto_pixels': int(auto_walk_px.sum()),
            'iou_in_image': round(float(inter / max(union, 1)), 3),
        },
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    np.savez_compressed(out_dir / 'geometry.npz', points=P.astype(np.float16), normal=N.astype(np.float16),
                        mask=mask, intrinsics=K, ground_up=up, ground_d=d)

    # ---- 图
    dep = P[..., 2]
    inv = np.where(valid, 1 / np.maximum(dep, 1e-3), 0)
    lo, hi = np.percentile(inv[valid], [1, 99])
    dimg = cv2.applyColorMap((np.clip((inv - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8), cv2.COLORMAP_INFERNO)
    dimg[~valid] = (40, 40, 40)
    cv2.imwrite(str(out_dir / 'depth.png'), dimg)

    himg = cv2.applyColorMap((np.clip(Y / 3, 0, 1) * 255).astype(np.uint8), cv2.COLORMAP_JET)
    himg[ground_px] = (150, 150, 150)
    himg[~valid] = (40, 40, 40)
    hz = [(0, horizon_v(0)), (W, horizon_v(W))]
    cv2.line(himg, (0, int(round(hz[0][1]))), (W, int(round(hz[1][1]))), (255, 255, 255), 2)
    cv2.line(himg, (0, HAND['cy']), (W, HAND['cy']), (0, 0, 0), 1)
    cv2.imwrite(str(out_dir / 'height.png'), cv2.addWeighted(himg, 0.75, bgr, 0.25, 0))

    comp = bgr.astype(np.float32)
    tint = np.zeros_like(comp)
    both, only_a, only_h = auto_walk_px & hand_walk_px, auto_walk_px & ~hand_walk_px, hand_walk_px & ~auto_walk_px
    tint[both] = (80, 200, 60); tint[only_a] = (30, 200, 240); tint[only_h] = (230, 120, 40)
    sel = both | only_a | only_h
    comp[sel] = comp[sel] * 0.45 + tint[sel] * 0.55
    comp = comp.astype(np.uint8)
    cv2.line(comp, (0, int(round(hz[0][1]))), (W, int(round(hz[1][1]))), (255, 255, 255), 1)
    cv2.imwrite(str(out_dir / 'walk_compare.jpg'), comp, [cv2.IMWRITE_JPEG_QUALITY, 92])

    # 俯视图：每格 1 像素再放大；远处在上、近处在下
    S = 4
    fp = np.full((nd, nx, 3), 245, np.uint8)
    fp[seen] = (205, 205, 205)
    fp[walk] = (150, 220, 140)
    fp[obst] = (60, 60, 200)
    fp = cv2.resize(fp[::-1], (nx * S, nd * S), interpolation=cv2.INTER_NEAREST)

    def to_fp(x, dd):
        return int(round((x - X0) / CELL * S)), int(round((D1 - dd) / CELL * S))

    for x0, x1, z0, z1 in BOXES.values():
        cv2.rectangle(fp, to_fp(x0, -z1), to_fp(x1, -z0), (200, 90, 20), 2)
    pc = PLANTER
    cv2.ellipse(fp, to_fp(pc['cx'], -pc['cz']), (int(pc['rx'] / CELL * S), int(pc['rz'] / CELL * S)), 0, 0, 360, (200, 90, 20), 2)
    for dd in range(0, int(D1) + 1, 5):
        y = to_fp(0, dd)[1]
        cv2.line(fp, (0, y), (12, y), (90, 90, 90), 1)
        cv2.putText(fp, f'{dd}m', (16, y + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (90, 90, 90), 1)
    cv2.circle(fp, to_fp(0, 0), 6, (0, 0, 0), -1)
    cv2.imwrite(str(out_dir / 'floorplan.png'), fp)
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('images', nargs='+')
    ap.add_argument('-o', '--out', default='experiments/moge2')
    ap.add_argument('--cam-height', type=float, help='按这个相机离地高度（米）统一缩放，不给就用模型自己的尺度')
    ap.add_argument('--tokens', type=int, default=2500, help='ViT 基础 token 数，1200–2500 之间，越多越细越慢')
    a = ap.parse_args()
    model, dev = load_model()
    rng = np.random.default_rng(0)
    for p in a.images:
        p = Path(p)
        r = probe(model, dev, p, Path(a.out) / (p.stem + (f'_h{a.cam_height:g}' if a.cam_height else '')), rng, a.tokens, a.cam_height)
        print(json.dumps(r, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
