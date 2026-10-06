// 看不见的代理几何：
//  - 遮挡体：只写深度不写颜色，角色走到树干、门柱后面会被挡住
//  - 影子接收面：ShadowMaterial，本身透明，只显示角色投下的影子
//  - 调试线框：按 G 显示，和视频里的黄色线框一样
import * as THREE from 'three';
import { PLANTER, TRUNK, BOXES } from './layout.js';

const occluderMat = new THREE.MeshBasicMaterial({ colorWrite: false });
const wireMat = new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85, depthTest: false });

export function createProxies() {
  const group = new THREE.Group();
  const shadowMat = new THREE.ShadowMaterial({ color: 0x241c30, opacity: 0.38, depthWrite: false });
  const debug = new THREE.Group();
  debug.visible = false;
  const clickable = [];   // 点到这些代理体 = 想去坐

  function add(geom, { occlude = true, receive = true, wire = true } = {}) {
    let occ = null;
    if (occlude) {
      occ = new THREE.Mesh(geom, occluderMat);
      occ.renderOrder = -10;
      group.add(occ);
    }
    if (receive) {
      const r = new THREE.Mesh(geom, shadowMat);
      r.receiveShadow = true;
      r.renderOrder = 10;
      group.add(r);
    }
    if (wire) {
      const l = new THREE.LineSegments(new THREE.EdgesGeometry(geom, 20), wireMat);
      l.renderOrder = 100;
      debug.add(l);
    }
    return occ;
  }

  // 地面：只接影子
  const ground = new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2).translate(0, 0, -30);
  add(ground, { occlude: false, wire: false });

  // 树池：椭圆柱（先做单位圆柱再按半径缩放）
  const planter = new THREE.CylinderGeometry(1, 1, PLANTER.h, 48, 1)
    .scale(PLANTER.rx, 1, PLANTER.rz)
    .translate(PLANTER.cx, PLANTER.h / 2, PLANTER.cz);
  clickable.push(add(planter));

  // 树干：圆台
  const trunk = new THREE.CylinderGeometry(TRUNK.rTop, TRUNK.rBottom, TRUNK.height, 24, 1)
    .translate(TRUNK.x, TRUNK.y0 + TRUNK.height / 2, TRUNK.z);
  clickable.push(add(trunk, { receive: false }));

  for (const [x0, x1, z0, z1, h] of Object.values(BOXES)) {
    const box = new THREE.BoxGeometry(x1 - x0, h, z1 - z0).translate((x0 + x1) / 2, h / 2, (z0 + z1) / 2);
    add(box);
  }

  // 调试：地面 1 m 网格
  const grid = new THREE.GridHelper(40, 40, 0x66e0ff, 0x66e0ff);
  grid.position.set(0, 0.003, -20);
  grid.material.transparent = true;
  grid.material.opacity = 0.25;
  debug.add(grid);

  group.add(debug);
  return { group, debug, shadowMat, clickable };
}
