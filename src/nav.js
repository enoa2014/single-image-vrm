// 简易导航网格：地面按 0.1 m 划格子，标出能走的格子，A* 寻路后拉直路径。
// 格子从哪来有两种：手工标定按代理几何算（handNav），自动标定直接读场景包里的 walk.png。
import { WALK, BLOCKERS, insideEllipse } from './layout.js';
import { HAND } from './calib.js';

export class NavGrid {
  /**
   * @param {{cell:number, x0:number, x1:number, d0:number, d1:number, data:Uint8Array}} g
   *   data：nd 行 × nx 列，1 = 能走；第 j 行是深度 d0 + (j + 0.5)·cell（D = 深度 = -z）
   */
  constructor({ cell, x0, x1, d0, d1, data }) {
    Object.assign(this, { cell, x0, x1, d0, d1, grid: data });
    this.nx = Math.round((x1 - x0) / cell);
    this.nd = Math.round((d1 - d0) / cell);
  }

  toCell(x, z) { return [Math.floor((x - this.x0) / this.cell), Math.floor((-z - this.d0) / this.cell)]; }
  toWorld(i, j) { return { x: this.x0 + (i + 0.5) * this.cell, z: -(this.d0 + (j + 0.5) * this.cell) }; }
  ok(i, j) { return i >= 0 && j >= 0 && i < this.nx && j < this.nd && this.grid[j * this.nx + i] === 1; }

  isWalkable(x, z) {
    const [i, j] = this.toCell(x, z);
    return this.ok(i, j);
  }

  /** 离 (x, z) 最近的能走的点。 */
  nearestWalkable(x, z) {
    const [ci, cj] = this.toCell(x, z);
    if (this.ok(ci, cj)) return { x, z };
    for (let r = 1; r < 200; r++) {
      let best = null;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !this.ok(ci + di, cj + dj)) continue;
        const p = this.toWorld(ci + di, cj + dj), d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (!best || d < best.d) best = { ...p, d };
      }
      if (best) return { x: best.x, z: best.z };
    }
    return null;
  }

  lineClear(a, b) {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (this.cell * 0.5));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (!this.isWalkable(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
    }
    return true;
  }

  /** A* 寻路，返回拉直后的路点（不含起点）。找不到返回 null。 */
  findPath(from, to) {
    const goal = this.nearestWalkable(to.x, to.z);
    const start = this.nearestWalkable(from.x, from.z);
    if (!goal || !start) return null;
    if (this.lineClear(start, goal)) return [goal];
    const NX = this.nx, ok = (i, j) => this.ok(i, j);
    const [si, sj] = this.toCell(start.x, start.z), [gi, gj] = this.toCell(goal.x, goal.z);
    const N = NX * this.nd, g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1);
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
    for (let k = gk; k !== sk; k = came[k]) cells.push(this.toWorld(k % NX, (k / NX) | 0));
    cells.reverse();
    cells[cells.length - 1] = goal;
    // 拉直：从当前点出发，尽量直连到最远的可见路点
    const out = [];
    let cur = start, idx = 0;
    while (idx < cells.length) {
      let far = idx;
      for (let k = cells.length - 1; k > idx; k--) if (this.lineClear(cur, cells[k])) { far = k; break; }
      out.push(cells[far]);
      cur = cells[far];
      idx = far + 1;
    }
    return out;
  }

  /** 调试用：把可走区域画成一张小图（绿=能走）。 */
  imageData() {
    const n = this.nx * this.nd, data = new Uint8Array(n * 4);
    for (let k = 0; k < n; k++) {
      data[k * 4 + 0] = this.grid[k] ? 60 : 255;
      data[k * 4 + 1] = this.grid[k] ? 255 : 60;
      data[k * 4 + 2] = 90;
      data[k * 4 + 3] = this.grid[k] ? 70 : 0;
    }
    return { data, width: this.nx, height: this.nd, x0: this.x0, x1: this.x1, d0: this.d0, d1: this.d1 };
  }
}

/** 手工标定：按 layout.js 的障碍和画面边缘算出格子。 */
export function handNav() {
  const cell = 0.1, x0 = -14, x1 = 14, d0 = 8, d1 = 29;
  const nx = Math.round((x1 - x0) / cell), nd = Math.round((d1 - d0) / cell);
  const blocked = (x, z) => {
    const d = -z;
    if (d < WALK.minDepth || d > WALK.maxDepth) return true;
    if (Math.abs(x) > (HAND.cx * d) / HAND.fx - WALK.edgeMargin) return true;
    const r = WALK.radius;
    for (const b of BLOCKERS) {
      if (b.type === 'ellipse' ? insideEllipse(b, x, z, r)
        : x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true;
    }
    return false;
  };
  const data = new Uint8Array(nx * nd);
  for (let j = 0; j < nd; j++) for (let i = 0; i < nx; i++) {
    data[j * nx + i] = blocked(x0 + (i + 0.5) * cell, -(d0 + (j + 0.5) * cell)) ? 0 : 1;
  }
  return new NavGrid({ cell, x0, x1, d0, d1, data });
}
