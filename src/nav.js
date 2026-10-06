// 简易导航网格：地面按 0.1 m 划格子，标出能走的格子，A* 寻路后拉直路径。
// 院子很小，格子法比真正的 navmesh 简单，效果够用。
import { WALK, BLOCKERS, insideEllipse } from './layout.js';
import { frameHalfWidthAt } from './calib.js';

const CELL = 0.1;
const X0 = -14, X1 = 14, D0 = 8, D1 = 29;   // D = 深度 = -z
const NX = Math.round((X1 - X0) / CELL), ND = Math.round((D1 - D0) / CELL);

function blockedRaw(x, z) {
  const d = -z;
  if (d < WALK.minDepth || d > WALK.maxDepth) return true;
  if (Math.abs(x) > frameHalfWidthAt(d) - WALK.edgeMargin) return true;
  const r = WALK.radius;
  for (const b of BLOCKERS) {
    if (b.type === 'ellipse' ? insideEllipse(b, x, z, r)
      : x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true;
  }
  return false;
}

const grid = new Uint8Array(NX * ND);   // 1 = 能走
for (let j = 0; j < ND; j++) for (let i = 0; i < NX; i++) {
  grid[j * NX + i] = blockedRaw(X0 + (i + 0.5) * CELL, -(D0 + (j + 0.5) * CELL)) ? 0 : 1;
}

const toCell = (x, z) => [Math.floor((x - X0) / CELL), Math.floor((-z - D0) / CELL)];
const toWorld = (i, j) => ({ x: X0 + (i + 0.5) * CELL, z: -(D0 + (j + 0.5) * CELL) });
const ok = (i, j) => i >= 0 && j >= 0 && i < NX && j < ND && grid[j * NX + i] === 1;

export function isWalkable(x, z) {
  const [i, j] = toCell(x, z);
  return ok(i, j);
}

/** 离 (x, z) 最近的能走的点。 */
export function nearestWalkable(x, z) {
  const [ci, cj] = toCell(x, z);
  if (ok(ci, cj)) return { x, z };
  for (let r = 1; r < 80; r++) {
    let best = null;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !ok(ci + di, cj + dj)) continue;
      const p = toWorld(ci + di, cj + dj), d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (!best || d < best.d) best = { ...p, d };
    }
    if (best) return { x: best.x, z: best.z };
  }
  return null;
}

function lineClear(a, b) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5));
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (!isWalkable(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
  }
  return true;
}

/** A* 寻路，返回拉直后的路点（不含起点）。找不到返回 null。 */
export function findPath(from, to) {
  const goal = nearestWalkable(to.x, to.z);
  const start = nearestWalkable(from.x, from.z);
  if (!goal || !start) return null;
  if (lineClear(start, goal)) return [goal];
  const [si, sj] = toCell(start.x, start.z), [gi, gj] = toCell(goal.x, goal.z);
  const N = NX * ND, g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const h = (i, j) => { const dx = Math.abs(i - gi), dy = Math.abs(j - gj); return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy); };
  // 二叉堆
  const heap = [], push = (f, k) => { heap.push([f, k]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
  const sk = sj * NX + si, gk = gj * NX + gi;
  g[sk] = 0; push(h(si, sj), sk);
  const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
  while (heap.length) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === gk) break;
    const i = k % NX, j = (k / NX) | 0;
    for (const [di, dj, c] of nb) {
      const ni = i + di, nj = j + dj;
      if (!ok(ni, nj) || (di && dj && (!ok(i + di, j) || !ok(i, j + dj)))) continue;
      const nk = nj * NX + ni, ng = g[k] + c;
      if (ng < g[nk]) { g[nk] = ng; came[nk] = k; push(ng + h(ni, nj), nk); }
    }
  }
  if (came[gk] === -1) return null;
  const cells = [];
  for (let k = gk; k !== sk; k = came[k]) cells.push(toWorld(k % NX, (k / NX) | 0));
  cells.reverse();
  cells[cells.length - 1] = goal;
  // 拉直：从当前点出发，尽量直连到最远的可见路点
  const out = [];
  let cur = start, idx = 0;
  while (idx < cells.length) {
    let far = idx;
    for (let k = cells.length - 1; k > idx; k--) if (lineClear(cur, cells[k])) { far = k; break; }
    out.push(cells[far]);
    cur = cells[far];
    idx = far + 1;
  }
  return out;
}

/** 调试用：把可走区域画成一张小图（绿=能走）。 */
export function walkableImageData() {
  const data = new Uint8Array(NX * ND * 4);
  for (let k = 0; k < NX * ND; k++) {
    data[k * 4 + 0] = grid[k] ? 60 : 255;
    data[k * 4 + 1] = grid[k] ? 255 : 60;
    data[k * 4 + 2] = 90;
    data[k * 4 + 3] = grid[k] ? 70 : 0;
  }
  return { data, width: NX, height: ND, x0: X0, x1: X1, d0: D0, d1: D1 };
}
