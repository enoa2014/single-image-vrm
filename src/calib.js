// 从一张背景图反推出来的相机。推算过程见 README「相机反推」。
//
// 世界坐标：Y 朝上，地面 y = 0，相机在 (0, CAM.height, 0)，朝 -Z 看，不旋转。
// 像素画的竖线全是竖直的，所以相机不低头也不抬头，地平线不在画面正中是靠
// "镜头平移"（主点 cy 偏下）做到的，和建筑摄影的移轴镜头一样。

export const IMG = { w: 1376, h: 768 };

export const CAM = {
  f: 1800,      // 焦距（像素）。决定纵深有多"深"：树池画得接近正圆、院子深约 24 m
  cx: 688,      // 主点 x：楼的正面是平的，没有左右偏转
  cy: 448,      // 主点 y = 地平线：近处门柱 2.5 m、远处楼门 2.1 m、自行车 1 m 联立得出
  height: 1.5,  // 相机离地高度（m）
};

// three.js 的 setViewOffset 需要一个以主点为中心的"完整画幅"，原图是其中一块。
export const FULL = {
  w: 2 * Math.max(CAM.cx, IMG.w - CAM.cx),
  h: 2 * Math.max(CAM.cy, IMG.h - CAM.cy),
};
export const IMG_IN_FULL = { x: FULL.w / 2 - CAM.cx, y: FULL.h / 2 - CAM.cy };
export const VFOV_DEG = (2 * Math.atan(FULL.h / 2 / CAM.f) * 180) / Math.PI;

/** 原图像素 → 地面点（世界坐标 x, z）。地平线以上返回 null。 */
export function groundFromPixel(u, v) {
  if (v <= CAM.cy + 0.5) return null;
  const depth = (CAM.f * CAM.height) / (v - CAM.cy);
  return { x: ((u - CAM.cx) * depth) / CAM.f, z: -depth };
}

/** 世界点 → 原图像素。 */
export function pixelFromWorld(x, y, z) {
  const depth = -z;
  return { u: CAM.cx + (CAM.f * x) / depth, v: CAM.cy + (CAM.f * (CAM.height - y)) / depth };
}

/** 某个深度处，1 米对应多少原图像素。 */
export const pxPerMeter = (depth) => CAM.f / depth;

/** 某个深度处，画面左右边缘对应的世界 x。 */
export const frameHalfWidthAt = (depth) => (CAM.cx * depth) / CAM.f;
