// 自动标定的场景包（tools/moge_scene.py 生成）：相机、逐像素深度、可走格子、能坐的边沿。
// 深度铺成一张网格，就是"自动生成的代理几何"，用法和手工的 proxies.js 一样：
//  - 遮挡体：只写深度不写颜色，角色走到树干、门柱后面会被挡住
//  - 影子接收面：ShadowMaterial，角色的影子落在地上、树池上、墙上
//  - 调试显示：按 G 显示（法线着色）
import * as THREE from 'three';
import { makeCalib } from './calib.js';
import { NavGrid } from './nav.js';

const STEP = 2;           // 网格每隔几个像素取一个顶点
const CUT = 0.03;         // 相邻顶点深度差超过 3% 就当作前后两层，不连起来（不然会拉出"橡皮墙"）
const GROUND_SINK = 0.02; // 地面网格往下沉 2 cm，免得挡住角色的鞋底

function loadImage(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}

/** 能坐的边沿：一串点，每个点带朝外的法线和椅面高度。 */
class SeatEdges {
  constructor(list) { this.list = list; }
  nearest(x, z) {
    let best = null, bd = Infinity;
    for (const s of this.list) {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    return best && { ...best, dist: Math.sqrt(bd) };
  }
}

/** @param {string} base 场景包目录的 URL（以 / 结尾） */
export async function loadScenePack(base) {
  const res = await fetch(`${base}scene.json`);
  if (!res.ok) throw new Error(`找不到场景 ${base}`);
  const meta = await res.json();
  const { w, h } = meta.image;
  const buf = await (await fetch(base + meta.geometry.file)).arrayBuffer();
  const half = new Uint16Array(buf, 0, w * h);
  const depth = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) depth[i] = THREE.DataUtils.fromHalfFloat(half[i]);
  const classes = new Uint8Array(buf, w * h * 2, w * h);   // 0 无效/天空，1 地面，2 物体

  const walkImg = await loadImage(base + meta.nav.file);
  const c = document.createElement('canvas');
  c.width = walkImg.width; c.height = walkImg.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(walkImg, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  const data = new Uint8Array(c.width * c.height);
  for (let i = 0; i < data.length; i++) data[i] = px[i * 4] > 127 ? 1 : 0;

  return {
    meta,
    calib: makeCalib({ w, h, ...meta.camera }),
    depth, classes,
    nav: new NavGrid({ ...meta.nav, data }),
    seats: new SeatEdges(meta.seats),
    backgrounds: Object.fromEntries(Object.entries(meta.backgrounds).map(([k, f]) => [k, base + f])),
    start: meta.start,
  };
}

export function createDepthProxies(pack) {
  const { calib, depth, classes } = pack;
  const { w, h } = calib.IMG;
  const nx = Math.floor((w - 1) / STEP) + 1, ny = Math.floor((h - 1) / STEP) + 1;
  const pos = new Float32Array(nx * ny * 3), vz = new Float32Array(nx * ny), vc = new Uint8Array(nx * ny);
  const p = [0, 0, 0];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const u = i * STEP, v = j * STEP, k = v * w + u, n = j * nx + i;
    vc[n] = classes[k];
    vz[n] = depth[k];
    if (!vc[n]) continue;
    calib.worldFromPixel(u + 0.5, v + 0.5, depth[k], p);
    if (vc[n] === 1) p[1] = -GROUND_SINK;
    pos[n * 3] = p[0]; pos[n * 3 + 1] = p[1]; pos[n * 3 + 2] = p[2];
  }
  const index = [];
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    if (!vc[a] || !vc[b] || !vc[c] || !vc[d]) continue;
    if (!(vc[a] === 1 && vc[b] === 1 && vc[c] === 1 && vc[d] === 1)) {
      const lo = Math.min(vz[a], vz[b], vz[c], vz[d]), hi = Math.max(vz[a], vz[b], vz[c], vz[d]);
      if (hi > lo * (1 + CUT)) continue;
    }
    index.push(a, c, b, b, c, d);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setIndex(index);
  geom.computeVertexNormals();
  geom.computeBoundingSphere();

  const group = new THREE.Group();
  const shadowMat = new THREE.ShadowMaterial({ color: 0x241c30, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });

  const occ = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
  occ.renderOrder = -10;
  const recv = new THREE.Mesh(geom, shadowMat);
  recv.receiveShadow = true;
  recv.renderOrder = 10;
  for (const m of [occ, recv]) m.frustumCulled = false;
  group.add(occ, recv);

  const debug = new THREE.Group();
  debug.visible = false;
  const shade = new THREE.Mesh(geom, new THREE.MeshNormalMaterial({ transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
  shade.renderOrder = 60;
  shade.frustumCulled = false;
  debug.add(shade);
  // 能坐的边沿：黄点
  const sp = new Float32Array(pack.seats.list.length * 3);
  pack.seats.list.forEach((s, i) => sp.set([s.x, s.h + 0.02, s.z], i * 3));
  const seatGeom = new THREE.BufferGeometry();
  seatGeom.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const seatPts = new THREE.Points(seatGeom, new THREE.PointsMaterial({ color: 0xffe066, size: 6, sizeAttenuation: false, depthTest: false }));
  seatPts.renderOrder = 100;
  debug.add(seatPts);
  group.add(debug);

  return {
    group, debug, shadowMat,
    triangles: index.length / 3,
    /** 原图像素 → 那里画的是什么：{cls, x, y, z}（cls：1 地面，2 物体），无效像素返回 null。 */
    pick(u, v) {
      u = Math.min(w - 1, Math.max(0, Math.floor(u))); v = Math.min(h - 1, Math.max(0, Math.floor(v)));
      const k = v * w + u;
      if (!classes[k]) return null;
      const [x, y, z] = calib.worldFromPixel(u + 0.5, v + 0.5, depth[k]);
      return { cls: classes[k], x, y, z };
    },
  };
}
