// 院子里的代理几何：都是照着背景图量出来的，量法见 README「代理几何」。
// 坐标单位为米，z 为负（在相机前方）。数值来自 calib.js 的像素↔地面换算。

export const PLANTER = {
  // 树池：椭圆柱。左端 (757,641)、前沿 (968,658)、右端藏在门柱后约 1134
  cx: 2.0, cz: -13.99, rx: 1.47, rz: 1.13, h: 0.46,
};

export const TRUNK = {
  // 大榕树树干：圆台。树池顶面处宽约 300 像素（含板根），往上收窄
  x: 2.35, z: -14.2, y0: PLANTER.h, rBottom: 1.05, rTop: 0.7, height: 5.2,
};

// 实心盒子：[xmin, xmax, zmin, zmax, 高度]
export const BOXES = {
  pillarL: [-5.3, -4.42, -13.44, -12.74, 2.56],   // 左门柱：底边 y=660，顶 y=298
  pillarR: [3.2, 4.01, -13.5, -12.74, 2.56],      // 右门柱：x 1140–1255
  gate: [4.01, 9.5, -13.8, -13.6, 2.3],           // 右侧铁门（底边 y≈645）
  shed: [-12, -6.75, -30, -24.1, 2.85],           // 自行车棚：立柱 x≈180，底 y≈560
  tricycle: [-6.9, -5.5, -23, -19, 1.1],          // 棚前三轮车
  rack: [-1.2, 1.2, -28.4, -27.6, 1.75],          // 晾衣架：底 y≈545
};

// 能走的范围
export const WALK = {
  minDepth: 8.9,     // 画面最底下（脚不出画）
  maxDepth: 27.2,    // 晾衣架、自行车前面
  edgeMargin: 0.35,  // 离画面左右边缘
  radius: 0.25,      // 角色占地半径
};

// 不可走的区域（在 nav.js 里会再按角色半径膨胀）
export const BLOCKERS = [
  { type: 'ellipse', ...PLANTER },
  ...Object.values(BOXES).map(([x0, x1, z0, z1]) => ({ type: 'box', x0, x1, z0, z1 })),
  { type: 'box', x0: -40, x1: -4.42, z0: -13.6, z1: -12.6 },  // 左门柱往左的院墙
  { type: 'box', x0: 3.3, x1: 40, z0: -40, z1: -12.6 },       // 右门柱和铁门后面（院外）
];

/** 椭圆上离 (x, z) 最近的点及朝外法线。 */
export function nearestOnEllipse(e, x, z) {
  let best = null;
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    const px = e.cx + e.rx * Math.cos(a), pz = e.cz + e.rz * Math.sin(a);
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (!best || d < best.d) best = { d, x: px, z: pz, a };
  }
  const nx = Math.cos(best.a) / e.rx, nz = Math.sin(best.a) / e.rz, len = Math.hypot(nx, nz);
  return { x: best.x, z: best.z, nx: nx / len, nz: nz / len, dist: Math.sqrt(best.d) };
}

/** 点是否在椭圆内（可指定向外膨胀量）。 */
export function insideEllipse(e, x, z, grow = 0) {
  const dx = (x - e.cx) / (e.rx + grow), dz = (z - e.cz) / (e.rz + grow);
  return dx * dx + dz * dz <= 1;
}

/** 能坐的地方：树池边沿。和自动标定的边沿点列表用同一个接口。 */
export const handSeats = {
  nearest(x, z) { return { ...nearestOnEllipse(PLANTER, x, z), h: PLANTER.h }; },
};
