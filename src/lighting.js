// 光照：太阳 + 环境光，白天 / 傍晚两套参数。
// 另外读取背景图上角色脚下的亮度：踩进画里的阴影（车棚影子、树荫）时，角色身上的阳光跟着变弱。
import * as THREE from 'three';

const PRESETS = {
  day: {
    sunDir: new THREE.Vector3(0.35, -0.85, 0.4).normalize(),   // 光的行进方向：从左后上方照来
    sunColor: new THREE.Color('#fff1dc'), sunI: 2.4,
    sky: new THREE.Color('#d9dcf0'), ground: new THREE.Color('#a8906f'), hemiI: 1.5,
    shadow: 0.36, shadowColor: new THREE.Color('#2a2230'),
  },
  dusk: {
    sunDir: new THREE.Vector3(0.88, -0.32, 0.25).normalize(),  // 夕阳从左边低低地照过来
    sunColor: new THREE.Color('#ffa868'), sunI: 2.3,
    sky: new THREE.Color('#9a88b8'), ground: new THREE.Color('#7a5a48'), hemiI: 1.1,
    shadow: 0.42, shadowColor: new THREE.Color('#2c1c34'),
  },
};
// 手工标定的院子："晒到太阳的地面"参考区域（原图像素）
const LIT_REF = { x0: 560, x1: 720, y0: 600, y1: 650 };

/**
 * @param {Uint8Array|null} classes 自动标定的像素类别（1 = 地面）。有它时，参考亮度取地面像素亮度的 80% 分位，
 *   也就是"晒到太阳的地面"大概多亮；没有就用院子的固定参考区域。
 */
function lumaSampler(img, IMG, classes) {
  const c = document.createElement('canvas');
  c.width = IMG.w; c.height = IMG.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, IMG.w, IMG.h);
  const d = g.getImageData(0, 0, IMG.w, IMG.h).data;
  const at = (x, y) => {
    x = Math.max(0, Math.min(IMG.w - 1, x | 0)); y = Math.max(0, Math.min(IMG.h - 1, y | 0));
    const i = (y * IMG.w + x) * 4;
    return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  };
  const avg = (x0, x1, y0, y1, step = 2) => {
    let s = 0, n = 0;
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) { s += at(x, y); n++; }
    return s / n;
  };
  let ref;
  if (classes) {
    const ls = [];
    for (let y = 0; y < IMG.h; y += 4) for (let x = 0; x < IMG.w; x += 4) if (classes[y * IMG.w + x] === 1) ls.push(at(x, y));
    ls.sort((a, b) => a - b);
    ref = ls.length ? ls[Math.floor(ls.length * 0.8)] : 128;
  } else ref = avg(LIT_REF.x0, LIT_REF.x1, LIT_REF.y0, LIT_REF.y1, 4);
  return { avg, ref };
}

export class Lighting {
  /**
   * @param {HTMLImageElement[]} imgs [白天, 傍晚]（只有一张就两边用同一张）
   * @param {ReturnType<import('./calib.js').makeCalib>} calib
   */
  constructor(scene, imgs, shadowMat, calib, classes = null) {
    this.calib = calib;
    this.samplers = [imgs[0], imgs[1] ?? imgs[0]].map((img) => lumaSampler(img, calib.IMG, classes));
    this.shadowMat = shadowMat;
    this.mix = 0;
    this.shade = 1;

    const sun = new THREE.DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: 0.5, far: 40 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 3;
    this.sun = sun;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    scene.add(sun, sun.target, this.hemi);
    this.tmpColor = new THREE.Color();
  }

  /** @param {number} mix 0 = 白天，1 = 傍晚 */
  update(dt, footPos, mix) {
    this.mix = mix;
    const a = PRESETS.day, b = PRESETS.dusk;
    const dir = a.sunDir.clone().lerp(b.sunDir, mix).normalize();

    // 脚下的画面亮度 → 是否站在画里的阴影中
    const p = this.calib.pixelFromWorld(footPos.x, 0.02, footPos.z);
    const r = 6;
    const l = this.samplers.map((s) => s.avg(p.u - r, p.u + r, p.v - r / 2, p.v + r / 2) / s.ref);
    const ratio = l[0] * (1 - mix) + l[1] * mix;
    const target = smoothstep(0.62, 0.9, ratio);
    this.shade += (target - this.shade) * (1 - Math.exp(-dt * 6));

    const sunI = (a.sunI * (1 - mix) + b.sunI * mix) * (0.18 + 0.82 * this.shade);
    this.sun.intensity = sunI;
    this.sun.color.copy(a.sunColor).lerp(b.sunColor, mix);
    this.hemi.color.copy(a.sky).lerp(b.sky, mix);
    this.hemi.groundColor.copy(a.ground).lerp(b.ground, mix);
    this.hemi.intensity = a.hemiI * (1 - mix) + b.hemiI * mix;

    this.sun.target.position.set(footPos.x, 0.8, footPos.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(dir, -15);
    this.sun.target.updateMatrixWorld();

    this.shadowMat.opacity = (a.shadow * (1 - mix) + b.shadow * mix) * (0.25 + 0.75 * this.shade);
    this.shadowMat.color.copy(a.shadowColor).lerp(b.shadowColor, mix);
  }
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
