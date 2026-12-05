// 背景和镜头。
// 关键：相机位置永远不动，只做"裁切 + 放大"（等于在原图上平移、推拉镜头）。
// 三维部分用 setViewOffset 渲染同一块画幅，背景图显示同一块区域，两者严格对齐。
import * as THREE from 'three';

/** @param {ReturnType<import('./calib.js').makeCalib>} calib */
export function createCamera(calib) {
  const camera = new THREE.PerspectiveCamera(calib.VFOV_DEG, calib.FULL.w / calib.FULL.h, 0.1, 200);
  camera.position.set(0, calib.height, 0);   // 位置和朝向永远不动
  const b = calib.cameraBasis();
  camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(...b.x), new THREE.Vector3(...b.y), new THREE.Vector3(...b.z)));
  return camera;
}

export function createBackground(texDay, texDusk) {
  for (const t of [texDay, texDusk]) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
  }
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tDay: { value: texDay }, tDusk: { value: texDusk }, mixVal: { value: 0 },
      uvOffset: { value: new THREE.Vector2(0, 0) }, uvScale: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tDay, tDusk; uniform float mixVal; uniform vec2 uvOffset, uvScale;
      varying vec2 vUv;
      void main() {
        vec2 uv = uvOffset + vUv * uvScale;
        gl_FragColor = mix(texture2D(tDay, uv), texture2D(tDusk, uv), mixVal);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
}

/** 镜头：跟随角色在原图范围内平移、推拉。 */
export class CameraRig {
  constructor(camera, bgMaterial, calib) {
    this.camera = camera;
    this.bg = bgMaterial;
    this.calib = calib;
    this.follow = true;
    this.followZoom = 1.45;
    this.zoom = 1;
    const { IMG } = calib;
    this.cx = IMG.w / 2;
    this.cy = IMG.h / 2;
    this.rect = { x: 0, y: 0, w: IMG.w, h: IMG.h };
    this.inspect = null;   // 调试：{ u, v, zoom } 把镜头推到原图某处
  }

  /** @param {{u:number,v:number}|null} target 角色在原图上的像素位置 */
  update(dt, target, snap = false) {
    const { IMG, FULL, IMG_IN_FULL } = this.calib;
    const k = snap || this.inspect ? 1 : 1 - Math.exp(-dt * 2.2);
    if (this.inspect) { target = this.inspect; }
    this.zoom += ((this.inspect?.zoom ?? (this.follow ? this.followZoom : 1)) - this.zoom) * k;
    const w = IMG.w / this.zoom, h = IMG.h / this.zoom;
    let tx = IMG.w / 2, ty = IMG.h / 2;
    if ((this.follow || this.inspect) && target) { tx = target.u; ty = target.v; }
    this.cx += (tx - this.cx) * k;
    this.cy += (ty - this.cy) * k;
    this.cx = clamp(this.cx, w / 2, IMG.w - w / 2);
    this.cy = clamp(this.cy, h / 2, IMG.h - h / 2);
    const r = this.rect;
    r.x = this.cx - w / 2; r.y = this.cy - h / 2; r.w = w; r.h = h;
    this.camera.setViewOffset(FULL.w, FULL.h, r.x + IMG_IN_FULL.x, r.y + IMG_IN_FULL.y, r.w, r.h);
    this.bg.uniforms.uvOffset.value.set(r.x / IMG.w, 1 - (r.y + r.h) / IMG.h);
    this.bg.uniforms.uvScale.value.set(r.w / IMG.w, r.h / IMG.h);
  }

  /** 原图像素 → 舞台上的比例位置（0–1）。 */
  toStage(u, v) {
    return { x: (u - this.rect.x) / this.rect.w, y: (v - this.rect.y) / this.rect.h };
  }
}

const clamp = (v, a, b) => (a > b ? (a + b) / 2 : Math.min(b, Math.max(a, v)));
