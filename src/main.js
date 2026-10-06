import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { IMG, CAM, pixelFromWorld } from './calib.js';
import { createProxies } from './proxies.js';
import { createCamera, createBackground, CameraRig } from './view.js';
import { Lighting } from './lighting.js';
import { Character } from './character.js';
import { retargetClip, sizeRatio } from './retarget.js';
import { walkableImageData } from './nav.js';

const BASE = import.meta.env.BASE_URL;
const ASSETS = {
  day: `${BASE}assets/bg/yard_day.jpg`,
  dusk: `${BASE}assets/bg/yard_dusk.jpg`,
  vrm: `${BASE}assets/vrm/pixiv_girl.vrm`,
  anim: `${BASE}assets/anim/ual_standard.glb`,
};
const CLIPS = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sitting_Enter', 'Sitting_Idle_Loop', 'Sitting_Exit'];
const START = { x: -0.6, z: -10.6 };

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');
const loadingEl = document.getElementById('loading');
const promptEl = document.getElementById('prompt');
const horizonEl = document.getElementById('horizon');
const statusEl = document.getElementById('status');

// ---------- 渲染器 ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.autoClear = false;

const scene = new THREE.Scene();
const camera = createCamera();

// 像素化：先画到低分辨率画布再用最近邻放大
const pixelRT = new THREE.WebGLRenderTarget(IMG.w / 2, IMG.h / 2, {
  minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType,
});
const blit = (() => {
  const mat = new THREE.ShaderMaterial({
    uniforms: { t: { value: pixelRT.texture } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D t; varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(t, vUv);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  const s = new THREE.Scene(); const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); m.frustumCulled = false; s.add(m);
  return { scene: s, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
})();

function resize() {
  const aspect = IMG.w / IMG.h;
  let w = window.innerWidth, h = window.innerHeight;
  if (w / h > aspect) w = Math.round(h * aspect); else h = Math.round(w / aspect);
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
resize();

// ---------- 加载 ----------
function loadImage(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}
const progress = {};
function setProgress(key, frac) {
  progress[key] = frac;
  const vals = Object.values(progress);
  loadingEl.querySelector('span').textContent = `${Math.round((vals.reduce((a, b) => a + b, 0) / 4) * 100)}%`;
}
function loadGLTF(url, key, plugins = []) {
  const loader = new GLTFLoader();
  plugins.forEach((p) => loader.register(p));
  return new Promise((res, rej) => loader.load(url, res, (e) => e.total && setProgress(key, e.loaded / e.total), rej));
}

const [imgDay, imgDusk, vrmGltf, animGltf] = await Promise.all([
  loadImage(ASSETS.day).then((i) => (setProgress('day', 1), i)),
  loadImage(ASSETS.dusk).then((i) => (setProgress('dusk', 1), i)),
  loadGLTF(ASSETS.vrm, 'vrm', [(parser) => new VRMLoaderPlugin(parser)]),
  loadGLTF(ASSETS.anim, 'anim'),
]);

const vrm = vrmGltf.userData.vrm;
VRMUtils.removeUnnecessaryVertices(vrm.scene);
VRMUtils.combineSkeletons(vrm.scene);
vrm.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });

const ratio = sizeRatio(animGltf.scene, vrm);
const clips = {};
for (const name of CLIPS) clips[name] = retargetClip(animGltf.animations.find((a) => a.name === name), animGltf.scene, vrm);

// ---------- 场景 ----------
const texDay = new THREE.Texture(imgDay); texDay.needsUpdate = true;
const texDusk = new THREE.Texture(imgDusk); texDusk.needsUpdate = true;
const bg = createBackground(texDay, texDusk);
const rig = new CameraRig(camera, bg.material);

const proxies = createProxies();
scene.add(proxies.group);
// 调试：可走区域
{
  const w = walkableImageData();
  const tex = new THREE.DataTexture(w.data, w.width, w.height);
  tex.needsUpdate = true;
  tex.magFilter = THREE.NearestFilter;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(w.x1 - w.x0, w.d1 - w.d0),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  plane.rotation.x = -Math.PI / 2;   // 平面的 +v 方向转到 -z，正好对应深度增加
  plane.position.set((w.x0 + w.x1) / 2, 0.004, -(w.d0 + w.d1) / 2);
  plane.renderOrder = 50;
  proxies.debug.add(plane);
}

const lighting = new Lighting(scene, imgDay, imgDusk, proxies.shadowMat);
const girl = new Character(vrm, clips, ratio);
girl.setPosition(START.x, START.z);
scene.add(girl.root);

// ---------- 输入 ----------
const keys = new Set();
const ui = { dusk: 0, duskTarget: 0, pixel: false, debug: false };
window.addEventListener('keydown', (e) => {
  if (e.repeat) { keys.add(e.code); return; }
  keys.add(e.code);
  switch (e.code) {
    case 'KeyE': case 'Space': girl.interact(); e.preventDefault(); break;
    case 'KeyT': ui.duskTarget = ui.duskTarget ? 0 : 1; break;
    case 'KeyC': rig.follow = !rig.follow; break;
    case 'KeyP': ui.pixel = !ui.pixel; break;
    case 'KeyG': ui.debug = !ui.debug; proxies.debug.visible = ui.debug; horizonEl.hidden = !ui.debug; break;
    case 'KeyH': document.getElementById('help').classList.toggle('hidden'); break;
  }
  updateStatus();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

function keyboardDir() {
  let x = 0, z = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) z -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) z += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  const l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l, run: keys.has('ShiftLeft') || keys.has('ShiftRight') };
}

const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
canvas.addEventListener('pointerdown', (e) => {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(proxies.clickable, false)[0];
  if (hit) { girl.goSit(hit.point.x, hit.point.z); return; }
  const p = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
  if (p) girl.goTo(p.x, p.z);
});

function updateStatus() {
  statusEl.textContent = [
    ui.duskTarget ? '傍晚' : '白天',
    rig.follow ? '镜头跟随' : '固定镜头',
    ui.pixel ? '像素化' : '',
    ui.debug ? '代理几何' : '',
  ].filter(Boolean).join(' · ');
}
updateStatus();

// ---------- 主循环 ----------
const timer = new THREE.Timer();
timer.connect(document);
const head = new THREE.Vector3();
let first = true;

function frame(time) {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 1 / 20);
  ui.dusk += (ui.duskTarget - ui.dusk) * (1 - Math.exp(-dt * 2.5));
  bg.material.uniforms.mixVal.value = ui.dusk;

  girl.update(dt, keyboardDir());
  girl.setLookAt(new THREE.Vector3(0, CAM.height, 0));
  vrm.update(dt);

  const chest = girl.chestWorld();
  rig.update(dt, pixelFromWorld(chest.x, chest.y, chest.z), first);
  first = false;
  lighting.update(dt, girl.position, ui.dusk);

  // 提示气泡：头顶
  const canSit = girl.canSit(), seated = girl.isSeated();
  if (canSit || seated) {
    head.set(girl.position.x, girl.root.position.y + 1.75 * ratio, girl.position.z);
    const p = pixelFromWorld(head.x, head.y, head.z), s = rig.toStage(p.u, p.v);
    promptEl.style.left = `${s.x * 100}%`;
    promptEl.style.top = `${s.y * 100}%`;
    promptEl.textContent = seated ? 'E 站起来' : 'E 坐下';
    promptEl.hidden = false;
  } else promptEl.hidden = true;
  if (ui.debug) {
    const s = rig.toStage(0, CAM.cy);
    horizonEl.style.top = `${s.y * 100}%`;
  }

  renderer.setRenderTarget(ui.pixel ? pixelRT : null);
  renderer.clear();
  renderer.render(bg.scene, bg.camera);
  renderer.clearDepth();
  renderer.render(scene, camera);
  if (ui.pixel) {
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(blit.scene, blit.camera);
  }
  requestAnimationFrame(frame);
}
loadingEl.hidden = true;
requestAnimationFrame(frame);

// 调试用
Object.assign(window, { THREE, scene, camera, girl, rig, lighting, vrm, ui });
