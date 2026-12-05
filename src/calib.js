// 相机标定：一张背景图对应的针孔相机。
//
// 世界坐标：Y 朝上，地面 y = 0，相机在 (0, height, 0)，-Z 是"往画里走"。
// 相机内部用 OpenCV 习惯（x 向右、y 向下、z 沿光轴向前），R 把它转到世界：世界 = R·p + (0, height, 0)。
//
// 两种来源：
//  - 手工标定（HAND）：像素画的竖线都是竖直的，所以相机不俯仰，地平线不在画面正中是靠
//    "镜头平移"（主点 cy 偏下）做到的。数值推算见 README「相机反推」。
//  - 自动标定：tools/moge_scene.py 用 MoGe-2 估出焦距和地面，主点在画面正中，相机略有俯仰。

export const HAND = {
  w: 1376, h: 768,
  fx: 1800, fy: 1800, // 焦距（像素）。决定纵深有多"深"：树池画得接近正圆、院子深约 24 m
  cx: 688,            // 主点 x：楼的正面是平的，没有左右偏转
  cy: 448,            // 主点 y = 地平线：近处门柱 2.5 m、远处楼门 2.1 m、自行车 1 m 联立得出
  height: 1.5,        // 相机离地高度（m）
  rotation: [1, 0, 0, 0, -1, 0, 0, 0, -1],
};

/**
 * @param {{w:number,h:number,fx:number,fy:number,cx:number,cy:number,height:number,rotation:number[]}} c
 *   rotation：3×3 行优先，OpenCV 相机坐标 → 世界
 */
export function makeCalib(c) {
  const R = c.rotation;
  const IMG = { w: c.w, h: c.h };
  // three.js 的 setViewOffset 需要一个以主点为中心的"完整画幅"，原图是其中一块。
  const FULL = { w: 2 * Math.max(c.cx, c.w - c.cx), h: 2 * Math.max(c.cy, c.h - c.cy) };
  const IMG_IN_FULL = { x: FULL.w / 2 - c.cx, y: FULL.h / 2 - c.cy };

  /** 相机坐标的方向 → 世界方向。 */
  const toWorld = (x, y, z) => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
  /** 原图像素的视线（世界方向，未归一化，光轴分量为 1）。 */
  const rayAt = (u, v) => toWorld((u - c.cx) / c.fx, (v - c.cy) / c.fy, 1);

  return {
    IMG, FULL, IMG_IN_FULL,
    height: c.height,
    fx: c.fx, fy: c.fy, cx: c.cx, cy: c.cy, R,
    VFOV_DEG: (2 * Math.atan(FULL.h / 2 / c.fy) * 180) / Math.PI,

    /** three.js 相机的旋转矩阵（列 = 相机 x、y、z 轴在世界里的方向）。OpenCV 的 y、z 和 three.js 相反。 */
    cameraBasis() {
      return { x: toWorld(1, 0, 0), y: toWorld(0, -1, 0), z: toWorld(0, 0, -1) };
    },

    /** 世界点 → 原图像素。 */
    pixelFromWorld(x, y, z) {
      const qx = x, qy = y - c.height, qz = z;   // 转置 = 逆
      const px = R[0] * qx + R[3] * qy + R[6] * qz;
      const py = R[1] * qx + R[4] * qy + R[7] * qz;
      const pz = R[2] * qx + R[5] * qy + R[8] * qz;
      return { u: c.cx + (c.fx * px) / pz, v: c.cy + (c.fy * py) / pz };
    },

    /** 原图像素 → 地面点（世界 x, z）。地平线以上返回 null。 */
    groundFromPixel(u, v) {
      const [rx, ry, rz] = rayAt(u, v);
      if (ry > -1e-6) return null;
      const t = c.height / -ry;
      return { x: rx * t, z: rz * t };
    },

    /** 原图像素 + 沿光轴的深度 → 世界点。 */
    worldFromPixel(u, v, depth, out = [0, 0, 0]) {
      const [rx, ry, rz] = rayAt(u, v);
      out[0] = rx * depth; out[1] = ry * depth + c.height; out[2] = rz * depth;
      return out;
    },

    /** 第 u 列上地平线的 y。 */
    horizonV(u) {
      return c.cy - (c.fy * (R[3] * (u - c.cx) / c.fx + R[5])) / R[4];
    },
  };
}
