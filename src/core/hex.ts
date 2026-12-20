// 육각 판의 기하 (PRD 4). 위아래가 수평인 육각 칸을 열마다 반 칸씩 엇갈려(홀수 열이 아래로) 가로 w × 세로 h 로 깐다.
// 칸 번호는 y * w + x (x = 열, y = 줄). 판 크기 n 은 정사각이면 한 변(수), 아니면 { w, h }. 좌표 단위: 육각의 위아래 폭(평평한 변 사이)이 1.
// 변: 0 위 · 1 오른위 · 2 오른아래 · 3 아래 · 4 왼아래 · 5 왼위 (이웃 칸 방향)
// 꼭짓점: 0 오른쪽 · 1 오른아래 · 2 왼아래 · 3 왼쪽 · 4 왼위 · 5 오른위 — 장치의 포트는 꼭짓점에 있다

/** 꼭짓점까지 거리 (외접원 반지름) */
export const HEX_R = 1 / Math.sqrt(3);
/** 열 사이 가로 간격 */
export const COL_STEP = 1.5 * HEX_R;
export type XY = { x: number; y: number };
/** 판 크기: 정사각이면 한 변, 아니면 가로 · 세로 칸 수.
 *  hex 가 있으면 육각 판이다: 반지름 hex(한 변 hex + 1)의 육각을 (2·hex + 1)² 상자에 담고, 상자에서 육각 밖 칸은 판이 아니다 (hex 브랜치 실험) */
export type Dim = number | { readonly w: number; readonly h: number; readonly hex?: number; readonly flat?: number };
export const dimW = (n: Dim) => (typeof n === 'number' ? n : n.w);
export const dimH = (n: Dim) => (typeof n === 'number' ? n : n.h);
/** 육각 판의 반지름 (가운데 칸에서 테두리 칸까지 거리). 직사각 판이면 undefined */
export const dimHex = (n: Dim) => (typeof n === 'number' ? undefined : n.hex);
/** 위아래가 평평한 육각 판의 크기 k (공간 확장 1 의 판, ROADMAP B125). 직사각 · 뾰족한 육각 판이면 undefined */
export const dimFlat = (n: Dim) => (typeof n === 'number' ? undefined : n.flat);
/** 칸 배열의 길이 (육각 판은 상자 전체. 판 밖 칸은 늘 비어 있다) */
export const dimCount = (n: Dim) => dimW(n) * dimH(n);
/** 가로 w · 세로 h 의 판 크기. 같으면 수 하나 */
export const dim = (w: number, h: number): Dim => (w === h ? w : { w, h });
/** 한 변이 side 칸인 육각 판. 반지름 R = side − 1, 상자는 (2R + 1)². R 이 홀수면 가운데 칸이 홀수 열이라 판이 반 칸 아래로 내려간다 */
export const hexDim = (side: number): Dim => { const R = side - 1, w = 2 * R + 1; return { w, h: w, hex: R }; };
/** 위아래가 평평한 육각 판 (칸과 같은 방향). 판의 꼭짓점은 칸과 같이 0 · 60 · … 도 쪽, 가운데에서 꼭짓점 칸까지 k√3 (2k 열).
 *  상자는 (4k + 1) 열 × (3k + 1) 줄, 위아래 변은 칸이 반 칸씩 엇갈려 지그재그다. k 가 짝수여야 상자에 꼭 맞는다. 칸 수 9k² + 3k + 1 (k = 4 → 157) */
export const flatDim = (k: number): Dim => ({ w: 4 * k + 1, h: 3 * k + 1, flat: k });
const dimKey = (n: Dim) => `${dimW(n)}x${dimH(n)}${dimHex(n) !== undefined ? `h${dimHex(n)}` : ''}${dimFlat(n) !== undefined ? `f${dimFlat(n)}` : ''}`;

/** 판의 가로 · 세로 크기 (육각 판은 가운데 열 높이 = 상자 높이) */
export const boardW = (n: Dim) => 2 * HEX_R + (dimW(n) - 1) * COL_STEP;
export const boardH = (n: Dim) => dimH(n) + (dimFlat(n) !== undefined ? 0 : dimHex(n) !== undefined ? (dimHex(n)! & 1) * 0.5 : dimW(n) > 1 ? 0.5 : 0);

/** 칸 가운데 */
export function center(n: Dim, i: number): XY {
  const w = dimW(n), x = i % w, y = Math.floor(i / w);
  return { x: HEX_R + x * COL_STEP, y: 0.5 + y + (x & 1 ? 0.5 : 0) };
}
/** 변 s 의 바깥쪽 방향 (단위 벡터). 변 가운데는 가운데에서 0.5 만큼 */
export const sideDir = (s: number): XY => { const a = ((-90 + 60 * s) * Math.PI) / 180; return { x: Math.cos(a), y: Math.sin(a) }; };
export const sideMid = (n: Dim, i: number, s: number): XY => { const c = center(n, i), d = sideDir(s); return { x: c.x + d.x * 0.5, y: c.y + d.y * 0.5 }; };
/** 꼭짓점 k (0 = 오른쪽, 시계 방향 60도씩) */
export const corner = (n: Dim, i: number, k: number): XY => { const c = center(n, i), a = (60 * k * Math.PI) / 180; return { x: c.x + Math.cos(a) * HEX_R, y: c.y + Math.sin(a) * HEX_R }; };
/** 변 s 의 두 꼭짓점 */
export const sideCorners = (s: number): [number, number] => [(s + 4) % 6, (s + 5) % 6];

// ── 칸 좌표 ─────────────────────────────────────────
/** 세 축 좌표 (q + r + s = 0). 옮기기 · 붙여넣기는 이 좌표로 더한다 — 열 엇갈림 때문에 (dx, dy) 로 더하면 모양이 일그러진다 */
export interface Cube { q: number; r: number }
export const toCube = (n: Dim, i: number): Cube => { const w = dimW(n), x = i % w, y = Math.floor(i / w); return { q: x, r: y - (x - (x & 1)) / 2 }; };
export const fromCube = (n: Dim, c: Cube): number => {
  const x = c.q, y = c.r + (x - (x & 1)) / 2, w = dimW(n);
  if (x < 0 || y < 0 || x >= w || y >= dimH(n)) return -1;
  return inBoard(n, y * w + x) ? y * w + x : -1;
};
/** 육각 판 가운데 칸(R, R)에서의 거리 */
const hexOut = (R: number, c: Cube) => { const m = { q: R, r: R - (R - (R & 1)) / 2 }; return (Math.abs(c.q - m.q) + Math.abs(c.r - m.r) + Math.abs(c.q + c.r - m.q - m.r)) / 2; };
/** 칸 i 가 판 안인가 (육각 판에서 상자 귀퉁이는 판 밖) */
export const inBoard = (n: Dim, i: number) => {
  if (i < 0 || i >= dimCount(n)) return false;
  const k = dimFlat(n);
  if (k !== undefined) {
    // 가운데 칸 (2k, 1.5k) 에서의 칸 가운데 거리: |dy| ≤ 1.5k 이고 √3|dx| + |dy| ≤ 3k (√3 · 열 간격 = 1.5)
    const w = dimW(n), x = i % w, dx = x - 2 * k, dy = Math.floor(i / w) - 1.5 * k + (x & 1 ? 0.5 : 0);
    return Math.abs(dy) <= 1.5 * k + 1e-9 && 1.5 * Math.abs(dx) + Math.abs(dy) <= 3 * k + 1e-9;
  }
  return dimHex(n) === undefined || hexOut(dimHex(n)!, toCube(n, i)) <= dimHex(n)!;
};
/** 판 안 칸 수 */
export const cellCount = (n: Dim) => { let k = 0; for (let i = 0; i < dimCount(n); i++) if (inBoard(n, i)) k++; return k; };
export const cubeAdd = (a: Cube, b: Cube): Cube => ({ q: a.q + b.q, r: a.r + b.r });
export const cubeSub = (a: Cube, b: Cube): Cube => ({ q: a.q - b.q, r: a.r - b.r });
export const cubeDist = (a: Cube, b: Cube) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
/** 변 s 쪽 이웃 (세 축 좌표의 방향) */
const CUBE_DIR: Cube[] = [{ q: 0, r: -1 }, { q: 1, r: -1 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }, { q: -1, r: 0 }];
export const neighbor = (n: Dim, i: number, s: number) => fromCube(n, cubeAdd(toCube(n, i), CUBE_DIR[s]));
/** 칸 i 에서 변 s 쪽으로 k 칸 (판 밖이면 -1) */
export const walk = (n: Dim, i: number, s: number, k: number) => fromCube(n, { q: toCube(n, i).q + CUBE_DIR[s].q * k, r: toCube(n, i).r + CUBE_DIR[s].r * k });

/** 클릭 범위: 칸 i 에서 육각 거리 r 안의 칸들 (r = 0 이면 그 칸, 1 이면 둘레 6칸까지 7칸, 2 면 19칸). 판 밖 칸은 뺀다 */
export function clickDisk(n: Dim, i: number, r: number): number[] {
  const c = toCube(n, i), out: number[] = [];
  for (let dq = -r; dq <= r; dq++) for (let dr = Math.max(-r, -dq - r); dr <= Math.min(r, -dq + r); dr++) {
    const k = fromCube(n, { q: c.q + dq, r: c.r + dr });
    if (k >= 0) out.push(k);
  }
  return out.sort((a, b) => a - b);
}

/** 점이 놓인 칸. 판 밖이면 -1 */
export function cellAt(n: Dim, p: XY): number {
  const x = p.x - HEX_R, y = p.y - 0.5;
  // 축 좌표 (위아래 평평한 육각: 가로 간격 1.5R, 세로 간격 1)
  const q = (2 / 3) * x / HEX_R, r = (-1 / 3) * x / HEX_R + (1 / Math.sqrt(3)) * y / HEX_R;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(-q - r), dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return fromCube(n, { q: rq, r: rr });
}

// ── 꽃모양 큰 장치 (PRD 11.4) ──────────────────────────
/** 큰 천체 조립기의 반지름: span 1 → 1칸, 2 → 7칸, 3 · 4 → 19칸 */
export const flowerR = (span = 1) => (span <= 1 ? 0 : span === 2 ? 1 : 2);
/** 가운데 칸 i 에서 반지름 R 안의 칸들. 판을 벗어나면 null */
export function flower(n: Dim, i: number, R: number): number[] | null {
  const c = toCube(n, i), out: number[] = [];
  for (let q = -R; q <= R; q++) for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) {
    const k = fromCube(n, { q: c.q + q, r: c.r + r });
    if (k < 0) return null;
    out.push(k);
  }
  return out;
}
/** 꼭짓점 k 쪽 방향 (단위 벡터) */
export const cornerDir = (k: number): XY => { const a = (60 * k * Math.PI) / 180; return { x: Math.cos(a), y: Math.sin(a) }; };
/** 큰 장치의 꼭짓점 k 쪽 포트: 그 방향 반직선 위에 놓인, 꽃모양 칸들의 꼭짓점 가운데 가장 먼 것. 가운데에서의 거리 */
export function flowerReach(R: number, k: number): number {
  if (!R) return HEX_R;
  const n = 4 * R + 3, mid = (2 * R + 1) * n + 2 * R + 1, cells = flower(n, mid, R)!, c = center(n, mid), d = cornerDir(k);
  let best = HEX_R;
  for (const i of cells) for (let j = 0; j < 6; j++) {
    const p = corner(n, i, j), x = p.x - c.x, y = p.y - c.y, along = x * d.x + y * d.y;
    if (Math.abs(x * d.y - y * d.x) < 1e-6 && along > best) best = along;
  }
  return best;
}
/** 장치의 꼭짓점 k 포트 (판 좌표). 큰 장치는 꽃모양 바깥 꼭짓점 */
export function portCorner(n: Dim, i: number, R: number, k: number): XY {
  const c = center(n, i), d = cornerDir(k), r = flowerReach(R, k);
  return { x: c.x + d.x * r, y: c.y + d.y * r };
}

// ── 틈을 따라가는 선 (PRD 5.4) ─────────────────────────
// 장치는 칸보다 살짝 작아 칸 사이 틈(육각의 변)이 선의 길이다. 꼭짓점과 변 가운데를 마디로 하는 그래프에서 가장 짧은 길을 찾는다
interface Graph { pts: XY[]; adj: number[][]; key: Map<string, number> }
const graphs = new Map<string, Graph>();
const keyOf = (p: XY) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
function graph(n: Dim): Graph {
  let g = graphs.get(dimKey(n));
  if (g) return g;
  g = { pts: [], adj: [], key: new Map() };
  const node = (p: XY) => { const k = keyOf(p); let i = g!.key.get(k); if (i === undefined) { i = g!.pts.length; g!.pts.push(p); g!.adj.push([]); g!.key.set(k, i); } return i; };
  const link = (a: number, b: number) => { if (!g!.adj[a].includes(b)) { g!.adj[a].push(b); g!.adj[b].push(a); } };
  for (let i = 0; i < dimCount(n); i++) for (let s = 0; s < 6; s++) {
    if (!inBoard(n, i)) break;
    const [ka, kb] = sideCorners(s), a = node(corner(n, i, ka)), b = node(corner(n, i, kb)), m = node(sideMid(n, i, s));
    link(a, m); link(m, b);
  }
  graphs.set(dimKey(n), g);
  return g;
}
export const nodeAt = (n: Dim, p: XY) => graph(n).key.get(keyOf(p)) ?? -1;
/** 가장 가까운 마디 (판 테두리 포트처럼 그래프 밖의 점에서 들어올 때) */
function nearest(g: Graph, p: XY): number {
  let best = 0, d = Infinity;
  g.pts.forEach((q, i) => { const e = Math.hypot(q.x - p.x, q.y - p.y); if (e < d) { d = e; best = i; } });
  return best;
}
/** a 에서 b 까지 틈을 따라가는 꺾은선. ban 은 지나지 않을 마디 (큰 장치 안쪽) */
export function hexRoute(n: Dim, a: XY, b: XY, ban?: (p: XY) => boolean): XY[] {
  const g = graph(n), s = nodeAt(n, a) >= 0 ? nodeAt(n, a) : nearest(g, a), t = nodeAt(n, b) >= 0 ? nodeAt(n, b) : nearest(g, b);
  const dist = new Float64Array(g.pts.length).fill(Infinity), prev = new Int32Array(g.pts.length).fill(-1), done = new Uint8Array(g.pts.length);
  dist[s] = 0;
  const open = [s];
  while (open.length) {
    let k = 0;
    for (let j = 1; j < open.length; j++) if (dist[open[j]] < dist[open[k]]) k = j;
    const u = open.splice(k, 1)[0];
    if (done[u]) continue;
    done[u] = 1;
    if (u === t) break;
    for (const v of g.adj[u]) {
      if (done[v] || (ban && v !== t && ban(g.pts[v]))) continue;
      const d = dist[u] + Math.hypot(g.pts[v].x - g.pts[u].x, g.pts[v].y - g.pts[u].y);
      if (d < dist[v] - 1e-9) { dist[v] = d; prev[v] = u; open.push(v); }
    }
  }
  const path: XY[] = [];
  for (let u = t; u >= 0; u = prev[u]) path.unshift(g.pts[u]);
  if (!path.length || nodeAt(n, path[0]) !== s) return [a, b];
  if (nodeAt(n, a) < 0) path.unshift(a);
  if (nodeAt(n, b) < 0) path.push(b);
  return path;
}
export const pathLength = (p: XY[]) => p.slice(1).reduce((s, q, k) => s + Math.hypot(q.x - p[k].x, q.y - p[k].y), 0);

// ── 화면 좌표 ─────────────────────────────────────────
// 화면은 가로 w · 세로 h 인 직사각형 (칸 크기 1). 육각 판을 그 가운데에 놓는다
export const viewOff = (n: Dim): XY => ({ x: (dimW(n) - boardW(n)) / 2, y: (dimH(n) - boardH(n)) / 2 });
export const toView = (n: Dim, p: XY): XY => { const o = viewOff(n); return { x: p.x + o.x, y: p.y + o.y }; };
export const fromView = (n: Dim, p: XY): XY => { const o = viewOff(n); return { x: p.x - o.x, y: p.y - o.y }; };
/** 칸 가운데 (화면 좌표) */
export const viewCenter = (n: Dim, i: number): XY => toView(n, center(n, i));
/** 화면 점이 놓인 칸 (판 밖이면 -1) */
export const viewCell = (n: Dim, p: XY): number => cellAt(n, fromView(n, p));
