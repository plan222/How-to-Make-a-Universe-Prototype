// 관 (PRD 5.4): 장치를 놓는 화면(시작 판 · 1단 구역)의 연결은 칸을 차지하는 관이다.
// 관은 출력 포트 앞 칸에서 입력 포트 앞 칸까지 이어진 칸들이고, 길이는 흐름 계산에 영향이 없다.
// 같은 흐름(같은 출력에서 나간 관, 같은 입력으로 들어가는 관)은 칸을 함께 쓴다. 다른 흐름끼리는 직각으로 곧게 지날 때만 한 칸을 함께 쓴다.
import { RESULT, coverOf, inPorts, outSide, outSides, portSide, supplyPort, type Grid, type Wire } from './design';

/** 북 · 동 · 남 · 서 */
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
export type WireKey = Pick<Wire, 'from' | 'to' | 'port' | 'out'>;
export const sameWire = (a: WireKey, b: WireKey) => a.from === b.from && a.to === b.to && a.port === b.port && (a.out ?? -1) === (b.out ?? -1);
/** 같은 흐름: 같은 출력에서 나갔거나 같은 입력으로 들어간다 */
export const sameFlow = (a: WireKey, b: WireKey) => (a.from === b.from && (a.out ?? -1) === (b.out ?? -1)) || (a.to === b.to && a.port === b.port);

/** 관이 칸을 차지하는 격자인가: 장치를 놓는 화면. 구역 사이 연결(2단 이상)은 칸을 차지하지 않는다 (PRD 5.4 · 6.2) */
export function isPipeGrid(g: Grid): boolean {
  return g.tier !== undefined ? g.tier <= 1 : !g.cells.some((c) => c?.kind === 'zone');
}

/** 변의 가운데 칸들. 짝수면 두 칸 — 넓은 포트 (PRD 6.2) */
const mids = (k: number) => (k % 2 ? [(k - 1) / 2] : [k / 2 - 1, k / 2]);
type Pt = [number, number];
/** 관의 끝: body 는 끝점 쪽 칸(장치의 칸, 판 포트면 판 밖), front 는 관이 닿는 칸. dir 은 관이 움직이는 방향 (출발은 body → front, 도착은 front → body) */
interface End { body: Pt[]; front: Pt[]; dir: number }
function deviceSide(g: Grid, i: number, side: number): { body: Pt[]; front: Pt[] } {
  const k = g.cells[i]?.span ?? 1, x0 = i % g.size, y0 = Math.floor(i / g.size);
  const body: Pt[] = mids(k).map((m) => (side === 0 ? [x0 + m, y0] : side === 2 ? [x0 + m, y0 + k - 1] : side === 3 ? [x0, y0 + m] : [x0 + k - 1, y0 + m]));
  return { body, front: body.map(([x, y]) => [x + DX[side], y + DY[side]]) };
}
function boardSide(n: number, side: number): { body: Pt[]; front: Pt[] } {
  const front: Pt[] = mids(n).map((m) => (side === 0 ? [m, 0] : side === 2 ? [m, n - 1] : side === 3 ? [0, m] : [n - 1, m]));
  return { front, body: front.map(([x, y]) => [x + DX[side], y + DY[side]]) };
}
export function srcEnd(g: Grid, w: WireKey): End | null {
  if (w.from >= 0) {
    const d = g.cells[w.from];
    if (!d) return null;
    const side = outSide(d, w.out);
    return { ...deviceSide(g, w.from, side), dir: side };
  }
  // 공급 0 · 1 · 2 = 위 · 아래 · 왼쪽 변
  const side = [0, 2, 3][supplyPort(w.from)];
  if (side === undefined) return null;
  return { ...boardSide(g.size, side), dir: (side + 2) % 4 };
}
export function dstEnd(g: Grid, w: WireKey): End | null {
  if (w.to === RESULT) return { ...boardSide(g.size, 1), dir: 1 };
  const d = g.cells[w.to];
  if (!d) return null;
  const side = portSide(d, w.port);
  return { ...deviceSide(g, w.to, side), dir: (side + 2) % 4 };
}
const inside = (g: Grid, [x, y]: Pt) => x >= 0 && y >= 0 && x < g.size && y < g.size;
const idx = (g: Grid, [x, y]: Pt) => y * g.size + x;
/** 장치가 없는 칸 (덮인 칸도 아니다) */
const open = (g: Grid, i: number) => !g.cells[i] && !coverOf(g).has(i);
/** 출력과 입력이 바로 맞붙었는가. 그러면 관 칸 없이 이어진다 */
export function touching(g: Grid, w: WireKey): boolean {
  const a = srcEnd(g, w), b = dstEnd(g, w);
  if (!a || !b) return false;
  return a.front.some(([x, y], i) => b.body.some(([p, q], j) => p === x && q === y && b.front[j][0] === a.body[i][0] && b.front[j][1] === a.body[i][1]));
}

/** 한 칸을 지나는 관 하나: 들어온 방향과 나가는 방향 */
export interface Use { w: Wire; inD: number; outD: number }
export interface Pipes {
  /** 관이 제대로 이어져 흐를 수 있는 선 */
  ok: Set<Wire>;
  /** 칸마다 지나는 관 (흐르는 것만) */
  at: Map<number, Use[]>;
}
const axis = (u: { inD: number; outD: number }) => (u.inD === u.outD ? u.inD % 2 : -1);
/** 이 칸에 관 u 가 들어설 수 있는가. 같은 흐름끼리는 함께 쓰고, 다른 흐름은 서로 직각으로 곧게 지날 때만 */
function fits(list: Use[] | undefined, u: Use): boolean {
  if (!list?.length) return true;
  const other = list.filter((x) => !sameFlow(x.w, u.w));
  if (!other.length) return true;
  const a = axis(u);
  if (a < 0) return false;
  return other.every((x) => axis(x) === 1 - a) && list.filter((x) => sameFlow(x.w, u.w)).every((x) => axis(x) === a);
}
/** 칸 목록 → 칸마다 (들어온 방향, 나가는 방향). 이어지지 않으면 null */
function steps(g: Grid, w: WireKey, path: readonly number[]): { cell: number; inD: number; outD: number }[] | null {
  const a = srcEnd(g, w), b = dstEnd(g, w);
  if (!a || !b || !path.length) return null;
  const n = g.size, at = (i: number): Pt => [i % n, Math.floor(i / n)];
  if (!a.front.some((p) => inside(g, p) && idx(g, p) === path[0])) return null;
  if (!b.front.some((p) => inside(g, p) && idx(g, p) === path[path.length - 1])) return null;
  const dirs: number[] = [a.dir];
  for (let k = 1; k < path.length; k++) {
    const [x, y] = at(path[k - 1]), [p, q] = at(path[k]);
    const d = DX.findIndex((dx, j) => dx === p - x && DY[j] === q - y);
    if (d < 0) return null;
    dirs.push(d);
  }
  dirs.push(b.dir);
  return path.map((cell, k) => ({ cell, inD: dirs[k], outD: dirs[k + 1] }));
}

const cache = new WeakMap<Grid, Pipes>();
/** 판의 관을 놓인 순서대로 깔아 본다. 앞의 관과 부딪히면 뒤의 관이 막힌다 */
export function pipesOf(g: Grid): Pipes {
  let hit = cache.get(g);
  if (hit) return hit;
  const ok = new Set<Wire>(), at = new Map<number, Use[]>();
  for (const w of g.wires) {
    if (!w.path) continue;
    if (!w.path.length) { if (touching(g, w)) ok.add(w); continue; }
    const st = steps(g, w, w.path);
    if (!st || new Set(w.path).size !== w.path.length) continue;
    const uses = st.map((s) => ({ w, inD: s.inD, outD: s.outD }));
    if (!st.every((s, k) => open(g, s.cell) && fits(at.get(s.cell), uses[k]))) continue;
    ok.add(w);
    st.forEach((s, k) => { const l = at.get(s.cell) ?? []; l.push(uses[k]); at.set(s.cell, l); });
  }
  hit = { ok, at };
  cache.set(g, hit);
  return hit;
}
/** 관이 지나는 칸 (장치를 놓을 수 없다) */
export const pipeAt = (g: Grid, i: number) => isPipeGrid(g) && !!pipesOf(g).at.get(i)?.length;
/** 칸 i 를 지나는 관들. 나중에 놓은 것이 뒤에 온다 */
export const pipesAt = (g: Grid, i: number): Use[] => (isPipeGrid(g) ? pipesOf(g).at.get(i) ?? [] : []);

// ── 경로 찾기 ─────────────────────────────────────
/** 가장 짧고, 가장 적게 꺾는 길. 같은 흐름의 관을 따라가면 조금 싸다 (갈림 · 합류) */
const STEP = 10, SHARE = 6, CROSS = 13, BEND = 1;
/** 다른 장치의 포트 바로 앞 칸은 되도록 피한다. 나중에 그 포트에 이을 관이 나갈 길을 막지 않게. 출력은 하나뿐이라 더 피한다 */
const IN_FRONT = 30, OUT_FRONT = 60;
export interface RouteOpt {
  /** 이 칸을 반드시 지난다 (관 고치기) */
  via?: number;
  /** 손으로 그린 앞부분. 그 끝에서 이어 그린다 */
  prefix?: readonly number[];
}
/** w 의 관 경로. 판에 w 가 있으면 그것은 빼고 본다. 길이 없으면 null, 맞붙었으면 [] */
export function routePipe(g: Grid, w: WireKey, o: RouteOpt = {}): number[] | null {
  const base: Grid = { ...g, wires: g.wires.filter((x) => !sameWire(x, w)) };
  const a = srcEnd(base, w), b = dstEnd(base, w);
  if (!a || !b) return null;
  if (!o.via && !o.prefix?.length && touching(base, w)) return [];
  const occ = pipesOf(base).at, n = g.size, me = w as Wire;
  const goal = new Set(b.front.filter((p) => inside(base, p)).map((p) => idx(base, p)));
  const mine = new Set([...a.front, ...b.front].filter((p) => inside(base, p)).map((p) => idx(base, p)));
  const fronts = new Map<number, number>();
  const mark = (i: number, side: number, cost: number) => { for (const p of deviceSide(base, i, side).front) if (inside(base, p)) fronts.set(idx(base, p), Math.max(fronts.get(idx(base, p)) ?? 0, cost)); };
  base.cells.forEach((d, i) => {
    if (!d || d.kind === 'zone') return;
    for (const side of outSides(d)) mark(i, side, OUT_FRONT);
    for (const port of inPorts(d)) mark(i, portSide(d, port), IN_FRONT);
  });
  const near = (c: number) => (mine.has(c) ? 0 : fronts.get(c) ?? 0);
  /** 칸 c 에 방향 d 로 들어선다. 다른 흐름이 있으면 곧게 지나야 한다 (cross) */
  const enter = (c: number, d: number): { cost: number; cross: boolean } | null => {
    if (!open(base, c)) return null;
    const list = occ.get(c);
    if (!list?.length) return { cost: STEP + near(c), cross: false };
    if (list.every((x) => sameFlow(x.w, me))) return { cost: SHARE, cross: false };
    return fits(list, { w: me, inD: d, outD: d }) ? { cost: CROSS + near(c), cross: true } : null;
  };
  const search = (starts: { c: number; d: number; cost: number; cross: boolean }[], done: (c: number, d: number, cross: boolean) => number | null, ban: Set<number>) => {
    const best = new Float64Array(n * n * 4).fill(Infinity), prev = new Int32Array(n * n * 4).fill(-1), crossAt = new Uint8Array(n * n * 4);
    const open_: { s: number; c: number }[] = [];
    const push = (s: number, c: number, from: number, cross: boolean) => { if (c < best[s]) { best[s] = c; prev[s] = from; crossAt[s] = cross ? 1 : 0; open_.push({ s, c }); } };
    for (const s of starts) if (!ban.has(s.c)) push(s.c * 4 + s.d, s.cost, -1, s.cross);
    let end = -1, endCost = Infinity;
    while (open_.length) {
      let k = 0;
      for (let j = 1; j < open_.length; j++) if (open_[j].c < open_[k].c) k = j;
      const { s, c } = open_.splice(k, 1)[0];
      if (c !== best[s] || c >= endCost) continue;
      const cell = s >> 2, d = s & 3, cross = crossAt[s] === 1, x = cell % n, y = (cell - x) / n;
      const fin = done(cell, d, cross);
      if (fin !== null && c + fin < endCost) { endCost = c + fin; end = s; }
      for (const nd of cross ? [d] : [d, (d + 1) % 4, (d + 3) % 4]) {
        const nx = x + DX[nd], ny = y + DY[nd];
        if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const nc = ny * n + nx;
        if (ban.has(nc)) continue;
        const e = enter(nc, nd);
        if (e) push(nc * 4 + nd, c + e.cost + (nd !== d ? BEND : 0), s, e.cross);
      }
    }
    if (end < 0) return null;
    const cells: number[] = [];
    for (let s = end; s >= 0; s = prev[s]) cells.unshift(s >> 2);
    return { cells, d: end & 3, cross: crossAt[end] === 1 };
  };
  const finish = (c: number, d: number, cross: boolean) => (goal.has(c) && (!cross || d === b.dir) ? (d !== b.dir ? BEND : 0) : null);
  let head: number[] = [], starts: { c: number; d: number; cost: number; cross: boolean }[];
  if (o.prefix?.length) {
    // 손으로 그린 칸들이 제대로 이어지는지 보고, 끝에서 이어 그린다. 다른 흐름을 지나는 칸에서는 꺾지 못한다
    let d = a.dir, cross = false, ok = a.front.some((p) => inside(base, p) && idx(base, p) === o.prefix![0]);
    for (let k = 0; ok && k < o.prefix.length; k++) {
      const c = o.prefix[k];
      if (k) {
        const p = o.prefix[k - 1], nd = DX.findIndex((v, j) => v === (c % n) - (p % n) && DY[j] === Math.floor(c / n) - Math.floor(p / n));
        if (nd < 0 || nd === (d + 2) % 4 || (cross && nd !== d)) { ok = false; break; }
        d = nd;
      }
      const e = enter(c, d);
      if (!e) { ok = false; break; }
      cross = e.cross;
    }
    if (!ok || new Set(o.prefix).size !== o.prefix.length) return null;
    head = o.prefix.slice(0, -1);
    const last = o.prefix[o.prefix.length - 1];
    if (goal.has(last) && (!cross || d === b.dir) && !o.via) return [...o.prefix];
    starts = [{ c: last, d, cost: 0, cross }];
  } else {
    starts = a.front.filter((p) => inside(base, p)).flatMap((p) => { const c = idx(base, p), e = enter(c, a.dir); return e ? [{ c, d: a.dir, cost: e.cost, cross: e.cross }] : []; });
  }
  const ban = new Set(head);
  if (o.via !== undefined) {
    const one = search(starts, (c) => (c === o.via ? 0 : null), ban);
    if (!one) return null;
    for (const c of one.cells.slice(0, -1)) ban.add(c);
    const two = search([{ c: o.via, d: one.d, cost: 0, cross: one.cross }], finish, ban);
    return two ? [...head, ...one.cells.slice(0, -1), ...two.cells] : null;
  }
  const r = search(starts, finish, ban);
  return r ? [...head, ...r.cells] : null;
}

/** 경로가 없는 선마다 차례로 관을 깐다 (시나리오 · 옛 배치). 길이 없으면 그대로 둔다 */
export function layPipes<T extends Grid>(g: T): T {
  if (!isPipeGrid(g) || g.wires.every((w) => w.path)) return g;
  let cur: T = g;
  g.wires.forEach((w, k) => {
    if (w.path) return;
    const path = routePipe({ ...cur, wires: cur.wires.filter((x, j) => j < k || x.path) }, w);
    if (path) { const wires = cur.wires.slice(); wires[k] = { ...w, path }; cur = { ...cur, wires }; }
  });
  return cur;
}
