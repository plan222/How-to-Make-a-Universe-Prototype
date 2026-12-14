// 판과 구역 안을 고치는 모든 동작. 놓으면 바로 내고 빼면 바로 돌려받는다 (ROADMAP 결정 4).
import { GEN_RES, MAX_STAGE, RECIPES, RES_NAME, isManual, type BasicKind, type Res } from './data';
import { mainProduct, outResAt } from './analysis';
import {
  RESULT, emptyDesign, emptyZone, hasOutput, hasStar, hasStorage, inPorts, intern, isEmptyZone, links, outSide, portSide, price, supplyCell, supplyId, supplyPort,
  type Design, type Device, type Grid, type Wire,
} from './design';
import { envOf, newRuntime, refresh, storeBlocked, type Game } from './game';
import { canDemolish, kindUnlocked, recipeUnlocked } from './tree';

/** 보고 있는 곳. path 는 가장 높은 단의 판부터 고른 구역 칸들이다. 비면 판 전체 (PRD 6.4) */
export interface Place { path: number[] }
export const mainPlace = (): Place => ({ path: [] });
export const isMain = (p: Place) => p.path.length === 0;

/** 그 깊이의 격자. 아직 빈 칸인 구역은 빈 설계로 본다 */
export function gridAt(g: Game, p: Place, depth = p.path.length): Grid {
  let cur: Grid = g.main, tier = g.stage;
  for (let i = 0; i < depth; i++) { tier--; cur = cur.cells[p.path[i]]?.design ?? emptyDesign(tier); }
  return cur;
}
/** 그 깊이의 격자가 몇 단 구역인가. 판 전체는 판 단계와 같다. 0 · 1 이면 칸에 장치를 놓는 화면이다 */
export const tierAt = (g: Game, p: Place, depth = p.path.length) => g.stage - depth;
/** 칸에 장치를 놓는 화면인가 (그렇지 않으면 구역 격자) */
export const isCellLevel = (g: Game, p: Place) => tierAt(g, p) <= 1;

function put(g: Game, p: Place, next: Grid) {
  const rebuild = (cur: Grid, tier: number, i: number): Grid => {
    if (i === p.path.length) return i === 0 ? next : intern(next as Design);
    const cells = cur.cells.slice(), k = p.path[i];
    const c = cells[k] ?? emptyZone(tier - 1);
    cells[k] = { ...c, design: rebuild(c.design!, tier - 1, i + 1) as Design };
    const grid = { ...cur, cells };
    return i === 0 ? grid : intern(grid as Design);
  };
  g.main = rebuild(g.main, g.stage, 0);
  if (p.path.length && !g.rt[p.path[0]]) g.rt[p.path[0]] = newRuntime();
  refresh(g);
}

export function canUse(g: Game, d: Device): boolean {
  if (d.kind === 'zone') return true;
  return kindUnlocked(g.levels, d.kind as BasicKind) && (!d.recipe || recipeUnlocked(g.levels, d.recipe));
}
/** 막힘 방지: 초반 장치 다섯은 판에 하나도 없으면 첫 1대가 무료 (ROADMAP A8) */
export const isFree = (g: Game, p: Place, d: Device) =>
  isMain(p) && g.stage <= 1 && ['manual_up', 'manual_down', 'manual_electron', 'manual_assembler', 'manual_storage'].includes(d.kind) && !g.main.cells.some((c) => c?.kind === d.kind);
export const placeCost = (g: Game, p: Place, d: Device) => (isFree(g, p, d) ? 0 : price(d));

export type Fail = 'energy' | 'tier' | 'manual' | 'occupied' | 'locked' | 'stored';
export const FAIL_TEXT: Record<Fail, string> = {
  energy: '에너지가 모자란다', tier: '이 화면에는 놓을 수 없다', occupied: '빈 칸이 아니다',
  manual: '수동 장치는 판이 구역이 되기 전(공간 확장 2 전)에만 쓴다',
  locked: '아직 해금하지 않았다', stored: '보관함에 재료가 남아 있다',
};
/** 이 화면에 놓을 수 있는가. 칸 화면에는 기본 장치, 구역 화면에는 한 단 아래 구역만. 항성 조립기는 마지막 판에만 (PRD 6.6) */
export function fitFail(g: Game, p: Place, d: Device): Fail | null {
  const t = tierAt(g, p);
  if (t <= 1) {
    if (d.kind === 'zone' || d.kind === 'star') return 'tier';
    // 수동 장치는 판이 구역이 되면 돌지 않는다 (ROADMAP 결정 10)
    return isManual(d.kind) && (!isMain(p) || g.stage >= 2) ? 'manual' : null;
  }
  if (d.kind === 'star') return isMain(p) && g.stage === MAX_STAGE ? null : 'tier';
  return d.kind === 'zone' && d.design!.tier === t - 1 ? null : 'tier';
}

export function place(g: Game, p: Place, i: number, d: Device): Fail | null {
  const grid = gridAt(g, p);
  if (!canUse(g, d)) return 'locked';
  if (grid.cells[i] && !(isEmptyZone(grid.cells[i]) && d.kind === 'star')) return 'occupied';
  const bad = fitFail(g, p, d);
  if (bad) return bad;
  const free = isFree(g, p, d), cost = placeCost(g, p, d);
  if (g.energy < cost) return 'energy';
  g.energy -= cost;
  const cells = grid.cells.slice();
  cells[i] = d;
  if (isMain(p)) { g.rt[i] = newRuntime(free); if (!g.built.includes(d.kind)) g.built.push(d.kind); }
  put(g, p, { ...grid, cells });
  return null;
}

export const refundOf = (g: Game, p: Place, i: number) => {
  const d = gridAt(g, p).cells[i];
  return !d || (isMain(p) && g.rt[i]?.free) ? 0 : price(d);
};
/** 철거. 구역 화면에서는 구역을 비운다 (안의 장치 가격 합을 돌려받는다).
 *  force 면 재료가 든 보관함도 비운다 — 구역은 돌면서 계속 쌓으니 먼저 비워 둘 수가 없다 (ROADMAP B34) */
export function remove(g: Game, p: Place, list: number[], force = false): Fail | null {
  if (!canDemolish(g.levels)) return 'locked';
  const grid = gridAt(g, p);
  const cells = grid.cells.slice();
  const gone = new Set<number>();
  let fail: Fail | null = null, back = 0;
  for (const i of list) {
    if (!cells[i]) continue;
    if (!force && (isMain(p) ? storeBlocked(g, i) : hasStorage(cells[i]!) && storeBlocked(g, p.path[0]))) { fail = 'stored'; continue; }
    back += refundOf(g, p, i);
    cells[i] = null;
    gone.add(i);
  }
  if (!gone.size) return fail;
  g.energy += back;
  if (isMain(p)) {
    for (const i of gone) g.rt[i] = null;
    g.flights = g.flights.filter((f) => !gone.has(f.from) && !gone.has(f.to));
  }
  put(g, p, { ...grid, cells, wires: grid.wires.filter((w) => !gone.has(w.from) && !gone.has(w.to)) });
  return fail;
}

/** 장치를 빈 칸으로 옮긴다. 값이 들지 않고, 이어진 선과 안에 든 것도 따라간다 */
export const move = (g: Game, p: Place, from: number, to: number): Fail | null => {
  const n = gridAt(g, p).size;
  return moveMany(g, p, [from], (to % n) - (from % n), Math.floor(to / n) - Math.floor(from / n));
};
/** 여럿을 같은 간격만큼 한꺼번에 옮긴다. 판 밖으로 나가거나 남의 칸에 겹치면 하나도 옮기지 않는다. 구역은 옮기지 않는다 */
export function moveMany(g: Game, p: Place, list: number[], dx: number, dy: number): Fail | null {
  const grid = gridAt(g, p), n = grid.size;
  if (!isCellLevel(g, p)) return 'tier';
  const sel = [...new Set(list)].filter((i) => grid.cells[i]);
  if (!sel.length || (!dx && !dy)) return null;
  const map = new Map<number, number>();
  for (const i of sel) {
    const x = (i % n) + dx, y = Math.floor(i / n) + dy;
    if (x < 0 || y < 0 || x >= n || y >= n) return 'occupied';
    map.set(i, y * n + x);
  }
  const set = new Set(sel);
  for (const t of map.values()) if (grid.cells[t] && !set.has(t)) return 'occupied';
  const at = (i: number) => map.get(i) ?? i;
  const cells = grid.cells.slice();
  for (const i of sel) cells[i] = null;
  for (const i of sel) cells[at(i)] = grid.cells[i];
  if (isMain(p)) {
    const rt = sel.map((i) => g.rt[i]);
    for (const i of sel) g.rt[i] = null;
    sel.forEach((i, k) => { g.rt[at(i)] = rt[k]; });
    g.flights = g.flights.map((f) => ({ ...f, from: at(f.from), to: at(f.to) }));
  }
  put(g, p, { ...grid, cells, wires: grid.wires.map((w) => ({ ...w, from: at(w.from), to: at(w.to) })) });
  return null;
}

/** 회전 · 조합법 · 꺼낼 자원 · 구역 이름 변경. 값이 들지 않는다 */
export function modify(g: Game, p: Place, i: number, change: Partial<Pick<Device, 'rot' | 'recipe' | 'res' | 'name'>>) {
  const grid = gridAt(g, p), d = grid.cells[i];
  if (!d || (change.recipe && !recipeUnlocked(g.levels, change.recipe))) return;
  const cells = grid.cells.slice();
  cells[i] = { ...d, ...change };
  if (isMain(p) && change.recipe) g.rt[i]!.buf = {};
  put(g, p, { ...grid, cells });
}
/** 구역은 돌지 않는다 (PRD 6.2) */
export const rotate = (g: Game, p: Place, list: number[]) => {
  for (const i of list) { const d = gridAt(g, p).cells[i]; if (d && d.kind !== 'zone') modify(g, p, i, { rot: (d.rot + 1) % 4 }); }
};
/** 구역 안에서 공급구가 받을 자원을 정한다. 가장 높은 단에는 공급구가 없다 */
export function setSupply(g: Game, p: Place, port: number, res: Res | null) {
  if (isMain(p)) return;
  const grid = gridAt(g, p) as Design;
  const supply = grid.supply.slice();
  supply[port] = res;
  put(g, p, { ...grid, supply, wires: res ? grid.wires : grid.wires.filter((w) => w.from !== supplyId(port)) });
}

// ── 선 ────────────────────────────────────────────
const DIR = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** 출력에서 입력 포트까지 가로 · 세로로 잰 거리 */
function reach(grid: Grid, from: number, to: number, port: number): number {
  const edge = (i: number, side: number) => [(i % grid.size) + DIR[side][0] / 2, Math.floor(i / grid.size) + DIR[side][1] / 2];
  const a = from >= 0 ? edge(from, outSide(grid.cells[from]!)) : edge(supplyCell(grid.size, supplyPort(from)), [0, 2, 3][supplyPort(from)]);
  const b = edge(to, portSide(grid.cells[to]!, port));
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}
/** from 에서 to 로 이을 포트를 고른다. 이을 수 없으면 이유를 돌려준다 */
export function pickPort(g: Game, grid: Grid, from: number, to: number, prefer = -1): { port: number } | { error: string } {
  const src = from >= 0 ? grid.cells[from] : null;
  if (from === to) return { error: '자기 자신에는 이을 수 없다' };
  if (from >= 0 ? !src || !hasOutput(src) : !grid.supply?.[supplyPort(from)]) return { error: '내보내는 것이 없다' };
  const env = envOf(g);
  const all = links(grid);
  // 기초 보관함에는 여러 종류가 들어 있어, 조립기의 입력마다 따로 이을 수 있다
  const dstKind = to >= 0 ? grid.cells[to]?.kind : undefined;
  const many = src?.kind === 'manual_storage' && (dstKind === 'manual_assembler' || dstKind === 'assembler');
  const linked = all.filter((l) => l.from === from && l.to === to);
  if (linked.length && !many) return { error: '이미 이어져 있다' };
  const handMade = !!src && isManual(src.kind);
  const resOf = (f: number) => (f >= 0 && grid.cells[f] && GEN_RES[grid.cells[f]!.kind]) || outResAt(grid, f, env);
  const res = resOf(from);
  if (to === RESULT) {
    const other = all.filter((l) => l.to === RESULT && !l.auto).map((l) => resOf(l.from)).find((r) => r);
    return other && res && other !== res ? { error: `결과에는 한 종류만 나간다 (${RES_NAME[other]})` } : { port: 0 };
  }
  const dst = grid.cells[to];
  const ports = dst ? inPorts(dst) : [];
  if (!dst || !ports.length) return { error: '받는 입력이 없다' };
  if (dst.kind === 'assembler' && dst.recipe && res && !RECIPES[dst.recipe]![res]) return { error: `${RES_NAME[dst.recipe]} 조합법에 없는 재료다` };
  if (dst.kind === 'star' && res && res !== 'hydrogen') return { error: '수소만 받는다' };
  if (dst.kind === 'void_in' || dst.kind === 'manual_storage') return { port: ports[0] };
  const left = ports.filter((q) => !linked.some((l) => l.port === q));
  if (!left.length) return { error: '이미 이어져 있다' };
  // 먼저 이어진 종류가 그 입력을 차지한다
  const feeds = (q: number) => all.filter((l) => l.to === to && l.port === q && !l.auto).map((l) => resOf(l.from) ?? (grid === g.main ? g.rt[to]!.lock[q] : null)).filter((r) => r);
  const touching = (q: number) => all.some((l) => l.to === to && l.port === q && l.auto && resOf(l.from) !== res);
  const ok = left.filter((q) => (dst.kind === 'zone' ? !res || dst.design!.supply[q] === res : true) && feeds(q).every((r) => r === res || (!res && handMade)));
  if (!ok.length) return { error: dst.kind === 'zone' ? '이 자원을 받는 공급이 없다' : '한 입력에는 같은 종류만 이을 수 있다' };
  if (ok.includes(prefer) && !touching(prefer)) return { port: prefer };
  const free = ok.filter((q) => !all.some((l) => l.to === to && l.port === q)).sort((a, b) => reach(grid, from, to, a) - reach(grid, from, to, b));
  return { port: ok.find((q) => res && feeds(q).includes(res)) ?? free[0] ?? ok[0] };
}
export function connect(g: Game, p: Place, from: number, to: number, prefer = -1): string | null {
  const grid = gridAt(g, p);
  const r = pickPort(g, grid, from, to, prefer);
  if ('error' in r) return r.error;
  put(g, p, { ...grid, wires: [...grid.wires, { from, to, port: r.port }] });
  return null;
}
export function disconnect(g: Game, p: Place, w: Wire) {
  const grid = gridAt(g, p);
  put(g, p, { ...grid, wires: grid.wires.filter((x) => !(x.from === w.from && x.to === w.to && x.port === w.port)) });
  if (isMain(p)) g.flights = g.flights.filter((f) => !(f.from === w.from && f.to === w.to && f.port === w.port));
}
/** 아직 이어지지 않은 출력을 모두 결과로 잇는다 */
export function connectRest(g: Game, p: Place): number {
  let n = 0;
  const used = new Set(links(gridAt(g, p)).map((l) => l.from));
  gridAt(g, p).cells.forEach((d, i) => { if (d && hasOutput(d) && !used.has(i) && connect(g, p, i, RESULT) === null) n++; });
  return n;
}

// ── 복사 · 붙여넣기 ──────────────────────────────────
export interface Clip { w: number; h: number; cells: { x: number; y: number; d: Device }[]; wires: Wire[] }
export function copy(grid: Grid, list: number[]): Clip | null {
  const sel = list.filter((i) => grid.cells[i]);
  if (!sel.length) return null;
  const xs = sel.map((i) => i % grid.size), ys = sel.map((i) => Math.floor(i / grid.size));
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const at = new Map(sel.map((i, k) => [i, k]));
  return {
    w: Math.max(...xs) - x0 + 1, h: Math.max(...ys) - y0 + 1,
    cells: sel.map((i, k) => ({ x: xs[k] - x0, y: ys[k] - y0, d: grid.cells[i]! })),
    // 칸 번호 대신 목록 순서로 적는다. 테두리 포트(음수)는 그대로 둔다
    wires: grid.wires.filter((w) => (at.has(w.from) || w.from < 0) && (at.has(w.to) || w.to < 0) && (at.has(w.from) || at.has(w.to)))
      .map((w) => ({ from: at.get(w.from) ?? w.from, to: at.get(w.to) ?? w.to, port: w.port })),
  };
}
export const clipCells = (c: Clip, size: number, x: number, y: number) =>
  c.cells.map((k) => (k.x + x < size && k.y + y < size ? (k.y + y) * size + k.x + x : -1));
export const clipCost = (c: Clip) => c.cells.reduce((s, k) => s + price(k.d), 0);
export function paste(g: Game, p: Place, c: Clip, x: number, y: number): Fail | null {
  const grid = gridAt(g, p), at = clipCells(c, grid.size, x, y);
  if (at.some((i) => i < 0 || grid.cells[i])) return 'occupied';
  if (c.cells.some((k) => !canUse(g, k.d))) return 'locked';
  const bad = c.cells.map((k) => fitFail(g, p, k.d)).find((f) => f);
  if (bad) return bad;
  const cost = clipCost(c);
  if (g.energy < cost) return 'energy';
  g.energy -= cost;
  const cells = grid.cells.slice();
  c.cells.forEach((k, n) => { cells[at[n]] = k.d; if (isMain(p)) { g.rt[at[n]] = newRuntime(); if (!g.built.includes(k.d.kind)) g.built.push(k.d.kind); } });
  const wires = c.wires.filter((w) => !isMain(p) || (w.from >= 0 && w.to >= 0))
    .map((w) => ({ from: w.from >= 0 ? at[w.from] : w.from, to: w.to >= 0 ? at[w.to] : w.to, port: w.port }));
  put(g, p, { ...grid, cells, wires: [...grid.wires, ...wires] });
  return null;
}

// ── 구역 복사 · 판 전체 복사 (PRD 6.5) ─────────────────
/** 같은 설계 · 같은 이름의 구역 (사본) */
export const sameZone = (a: Device | null | undefined, b: Device) => !!a && a.kind === 'zone' && b.kind === 'zone' && a.design === b.design && a.name === b.name;
/** 구역 src 를 칸 i 에 덮어쓸 때 내는 값. 음수면 돌려받는다 */
export function zoneCost(g: Game, p: Place, i: number, src: Device): number {
  const old = gridAt(g, p).cells[i];
  return price(src) - (old ? price(old) : 0);
}
/** 덮어쓰면 안 되는 이유. 재료가 든 보관함을 보관함 없는 구역으로 덮지 않는다 */
function overFail(g: Game, p: Place, old: Device | null, i: number, src: Device): Fail | null {
  if (old?.kind === 'star') return 'occupied';
  const bad = fitFail(g, p, src);
  if (bad) return bad;
  if (old && hasStorage(old) && !hasStorage(src) && storeBlocked(g, isMain(p) ? i : p.path[0])) return 'stored';
  return null;
}
/** 덮어쓴 칸의 선 · 상태를 맞춘다. 새 구역에 없는 공급 자리로 들어오던 선은 끊긴다 */
function settle(g: Game, p: Place, i: number, src: Device, wires: Wire[]): Wire[] {
  const ports = inPorts(src);
  if (isMain(p)) { const r = g.rt[i] ?? newRuntime(); r.buf = {}; if (!hasStar(src)) r.star = 0; g.rt[i] = r; }
  return wires.filter((w) => w.to !== i || ports.includes(w.port));
}
/** 구역 복사: 칸 i 에 붙인다. 찬 칸은 덮어쓰고 차액만 낸다 */
export function pasteZone(g: Game, p: Place, i: number, src: Device): Fail | null {
  const grid = gridAt(g, p), old = grid.cells[i];
  if (sameZone(old, src)) return null;
  const bad = overFail(g, p, old, i, src);
  if (bad) return bad;
  const cost = zoneCost(g, p, i, src);
  if (g.energy < cost) return 'energy';
  g.energy -= cost;
  const cells = grid.cells.slice();
  cells[i] = src;
  put(g, p, { ...grid, cells, wires: settle(g, p, i, src, grid.wires.slice()) });
  return null;
}
/** 판 전체 복사의 계획: 원본 · 항성 칸 · 이미 같은 칸은 건너뛴다. 에너지가 모자라면 왼쪽 위부터 살 수 있는 만큼 */
export function fillPlan(g: Game, p: Place, from: number) {
  const grid = gridAt(g, p), src = grid.cells[from]!;
  let empty = 0, over = 0, cost = 0, money = g.energy, fit = 0, fitCost = 0, stop = false;
  const cells: number[] = [];
  grid.cells.forEach((c, i) => {
    if (i === from || sameZone(c, src) || overFail(g, p, c, i, src)) return;
    const k = zoneCost(g, p, i, src);
    if (isEmptyZone(c)) empty++; else over++;
    cost += k;
    if (!stop && money >= k) { money -= k; fit++; fitCost += k; cells.push(i); } else stop = true;
  });
  return { empty, over, cost, fit, fitCost, cells };
}
/** 판 전체 복사. 바꾼 칸 수를 돌려준다 */
export function fillZones(g: Game, p: Place, from: number): number {
  const grid = gridAt(g, p), src = grid.cells[from];
  if (!src || src.kind !== 'zone') return 0;
  const plan = fillPlan(g, p, from);
  if (!plan.cells.length) return 0;
  const cells = grid.cells.slice();
  let wires = grid.wires.slice();
  for (const i of plan.cells) { cells[i] = src; wires = settle(g, p, i, src, wires); }
  g.energy -= plan.fitCost;
  put(g, p, { ...grid, cells, wires });
  return plan.cells.length;
}

/** 구역 이름: 붙인 이름, 없으면 결과물 + "구역" (UI U5.6) */
export function zoneName(g: Game, d: Device): string {
  if (d.name) return d.name;
  if (isEmptyZone(d)) return '빈 구역';
  const r = mainProduct(d.design!, envOf(g));
  return r ? `${RES_NAME[r]} 구역` : '구역';
}
/** 좌표 이름: 열은 A, B, C…, 줄은 1, 2, 3… (UI U5.6) */
export const coordName = (size: number, i: number) => `${String.fromCharCode(65 + (i % size))}${Math.floor(i / size) + 1}`;
