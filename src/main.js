import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { HAND, makeCalib } from './calib.js';
import { createProxies } from './proxies.js';
import { createCamera, createBackground, CameraRig } from './view.js';
import { Lighting } from './lighting.js';
import { Character } from './character.js';
import { retargetClip, sizeRatio } from './retarget.js';
import { handNav } from './nav.js';
import { handSeats } from './layout.js';
import { loadScenePack, createDepthProxies } from './depthScene.js';

const BASE = import.meta.env.BASE_URL;
const ASSETS = {
  vrm: `${BASE}assets/vrm/pixiv_girl.vrm`,
  anim: `${BASE}assets/anim/ual_standard.glb`,
};
const CLIPS = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sitting_Enter', 'Sitting_Idle_Loop', 'Sitting_Exit'];

// 场景：?scene=hand 是手工标定的院子，其他名字从 assets/scenes/<名字>/ 读自动标定的场景包
const SCENE = new URLSearchParams(location.search).get('scene') || 'yard';
const HAND_MODE = SCENE === 'hand';

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');
const loadingEl = document.getElementById('loading');
const promptEl = document.getElementById('prompt');
const horizonEl = document.getElementById('horizon');
const statusEl = document.getElementById('status');

// 场景列表（说明面板里切换用）
fetch(`${BASE}assets/scenes/index.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []).then((list) => {
  const el = document.getElementById('scenes');
  const items = [...list.map((s) => [s.name, s.title]), ['hand', '院子（手工标定）']];
  el.replaceChildren(...items.map(([name, title]) => {
    const a = document.createElement('a');
    a.href = `?scene=${encodeURIComponent(name)}`;
    a.textContent = title;
    if (name === SCENE) a.setAttribute('aria-current', 'true');
    return a;
  }));
});

let pack = null;
try {
  if (!HAND_MODE) pack = await loadScenePack(`${BASE}assets/scenes/${encodeURIComponent(SCENE)}/`);
} catch (err) {
  loadingEl.querySelector('div').textContent = `场景加载失败：${err.message}`;
  throw err;
}
const calib = HAND_MODE ? makeCalib(HAND) : pack.calib;
const { IMG } = calib;
const nav = HAND_MODE ? handNav() : pack.nav;
const seats = HAND_MODE ? handSeats : pack.seats;
const START = HAND_MODE ? { x: -0.6, z: -10.6 } : pack.start;
const BG = HAND_MODE
  ? { day: `${BASE}assets/bg/yard_day.jpg`, dusk: `${BASE}assets/bg/yard_dusk.jpg` }
  : pack.backgrounds;
const bgDay = BG.day ?? Object.values(BG)[0], bgDusk = BG.dusk ?? null;

// ---------- 渲染器 ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.autoClear = false;

const scene = new THREE.Scene();
const camera = createCamera(calib);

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
const progress = { day: 0, dusk: bgDusk ? 0 : 1, vrm: 0, anim: 0 };
function setProgress(key, frac) {
  progress[key] = frac;
  const vals = Object.values(progress);
  loadingEl.querySelector('span').textContent = `${Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100)}%`;
}
function loadGLTF(url, key, plugins = []) {
  const loader = new GLTFLoader();
  plugins.forEach((p) => loader.register(p));
  return new Promise((res, rej) => loader.load(url, res, (e) => e.total && setProgress(key, e.loaded / e.total), rej));
}

const [imgDay, imgDusk, vrmGltf, animGltf] = await Promise.all([
  loadImage(bgDay).then((i) => (setProgress('day', 1), i)),
  bgDusk ? loadImage(bgDusk).then((i) => (setProgress('dusk', 1), i)) : null,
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
const texDusk = imgDusk ? new THREE.Texture(imgDusk) : texDay; texDusk.needsUpdate = true;
const bg = createBackground(texDay, texDusk);
const rig = new CameraRig(camera, bg.material, calib);

// 代理几何：手工标定用手量的盒子和柱体，自动标定用深度网格
const proxies = HAND_MODE ? createProxies() : createDepthProxies(pack);
scene.add(proxies.group);
// 调试：可走区域
{
  const w = nav.imageData();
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

const lighting = new Lighting(scene, [imgDay, imgDusk].filter(Boolean), proxies.shadowMat, calib, pack?.classes);
const girl = new Character(vrm, clips, ratio, { nav, seats });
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
    case 'KeyT': if (imgDusk) ui.duskTarget = ui.duskTarget ? 0 : 1; break;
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
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  raycaster.setFromCamera(new THREE.Vector2(fx * 2 - 1, -fy * 2 + 1), camera);
  if (HAND_MODE) {
    const hit = raycaster.intersectObjects(proxies.clickable, false)[0];
    if (hit) { girl.goSit(hit.point.x, hit.point.z); return; }
  } else {
    // 点到的像素画的是物体：离能坐的边沿近就去坐，否则走到它脚下
    const hit = proxies.pick(rig.rect.x + fx * rig.rect.w, rig.rect.y + fy * rig.rect.h);
    if (hit?.cls === 2) {
      const s = seats.nearest(hit.x, hit.z);
      if (s && s.dist < 1.0 && hit.y > 0.15) girl.goSit(hit.x, hit.z);
      else girl.goTo(hit.x, hit.z);
      return;
    }
  }
  const p = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
  if (p) girl.goTo(p.x, p.z);
});

function updateStatus() {
  statusEl.textContent = [
    HAND_MODE ? '手工标定' : 'MoGe-2 自动标定',
    imgDusk ? (ui.duskTarget ? '傍晚' : '白天') : '',
    rig.follow ? '镜头跟随' : '固定镜头',
    ui.pixel ? '像素化' : '',
    ui.debug ? (HAND_MODE ? '代理几何' : '深度网格') : '',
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
  girl.setLookAt(new THREE.Vector3(0, calib.height, 0));
  vrm.update(dt);

  const chest = girl.chestWorld();
  rig.update(dt, calib.pixelFromWorld(chest.x, chest.y, chest.z), first);
  first = false;
  lighting.update(dt, girl.position, ui.dusk);

  // 提示气泡：头顶
  const canSit = girl.canSit(), seated = girl.isSeated();
  if (canSit || seated) {
    head.set(girl.position.x, girl.root.position.y + 1.75 * ratio, girl.position.z);
    const p = calib.pixelFromWorld(head.x, head.y, head.z), s = rig.toStage(p.u, p.v);
    promptEl.style.left = `${s.x * 100}%`;
    promptEl.style.top = `${s.y * 100}%`;
    promptEl.textContent = seated ? 'E 站起来' : 'E 坐下';
    promptEl.hidden = false;
  } else promptEl.hidden = true;
  if (ui.debug) {
    const s = rig.toStage(0, calib.horizonV(IMG.w / 2));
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
Object.assign(window, { THREE, scene, camera, girl, rig, lighting, vrm, ui, calib, nav, seats, pack, proxies });
