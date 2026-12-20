// 판과 구역 안을 고치는 모든 동작. 놓으면 바로 내고 빼면 바로 돌려받는다 (ROADMAP 결정 4).
import { GEN_RES, PRICE, PRICE_STEP, RECIPES, RES_NAME, isLimited, isManual, type BasicKind, type Res } from './data';
import { mainProduct, outResAt } from './analysis';
import {
  anchorOf, dimOf, isResult, outPorts, resultId, sidePt, coverOf, emptyDesign, emptyZone, hasCel, hasOutput, hasStorage, inPorts, intern, ioOf, isEmptyZone, isFreeCell, isStore, links, outSide, portPoint, portSide, price, stripCel, supplyId, supplyPort,
  type Design, type Device, type Grid, type Io, type Wire,
} from './design';
import { CEL_COUNT, celNeed, celSpan, celViewTier } from './celestial';
import { canRecipe, celBlocked, envOf, findCel, newRuntime, paidCount, refresh, repackSlots, storeBlocked, type Game } from './game';
import { canDemolish, kindUnlocked } from './tree';
import { center, cubeAdd, cubeSub, dimW, flower, flowerR, fromCube, inBoard, toCube, type Dim } from './hex';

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
  return kindUnlocked(g.levels, d.kind as BasicKind) && (!d.recipe || canRecipe(g, d.recipe));
}
/** 지금 목표 천체의 설계도. 판에 이미 놓였거나 모두 만들었으면 없다 (PRD 11.3) */
export function celDevice(g: Game): Device | null {
  if (g.cel.k >= CEL_COUNT || !kindUnlocked(g.levels, 'celestial') || findCel(g)) return null;
  const k = celSpan(g.cel.k);
  return { kind: 'celestial', rot: 0, ...(k > 1 ? { span: k } : {}) };
}
const isQuarkHand = (k: string) => k === 'manual_up' || k === 'manual_down';
/** 막힘 방지: 초반 장치 다섯은 판에 하나도 없으면 첫 1대가 무료 (ROADMAP A8).
 *  업 · 다운쿼크는 종류마다 manual_free 대(확장 노드 +1, 빅뱅 3분 +1), 핵자 조립기는 hand_asm_free 대 (B108) */
export const isFree = (g: Game, p: Place, d: Device) =>
  isMain(p) && g.stage <= 1 && ['manual_up', 'manual_down', 'manual_electron', 'manual_assembler', 'manual_storage'].includes(d.kind)
  && g.main.cells.filter((c) => c?.kind === d.kind).length < (isQuarkHand(d.kind) ? g.stats.manual_free : d.kind === 'manual_assembler' ? g.stats.hand_asm_free : 1);
/** 무료 대수를 넘어 사서 놓을 수 있는가: 업 · 다운쿼크 · 핵자 조립기는 확장 노드를 사야 한다 (B108) */
export const buyFail = (g: Game, p: Place, d: Device): Fail | null =>
  isFree(g, p, d) ? null : isQuarkHand(d.kind) && !g.stats.manual_buy ? 'buyQuark' : d.kind === 'manual_assembler' && !g.stats.hand_asm_buy ? 'buyAsm' : null;
/** 판에 하나 더 사서 놓을 때의 가격 (ROADMAP B114). 산 대수(+ extra)마다 PRICE_STEP 씩 오르고,
 *  장치 가격 고정 뒤에는 그때 대수에서 멈춘다. 구역 설계 안과 오르지 않는 장치는 기본 가격 */
export function unitPrice(g: Game, p: Place, d: Device, extra = 0): number {
  const step = d.kind === 'zone' ? 0 : PRICE_STEP[d.kind] ?? 0;
  if (!step || !isMain(p)) return price(d);
  const n = Math.max(0, Math.min(paidCount(g, d.kind) + extra, g.priceLock?.[d.kind] ?? Infinity));
  return PRICE[d.kind as BasicKind] + step * n;
}
export const placeCost = (g: Game, p: Place, d: Device) => (isFree(g, p, d) ? 0 : unitPrice(g, p, d));

export type Fail = 'energy' | 'tier' | 'manual' | 'occupied' | 'locked' | 'stored' | 'cel' | 'one' | 'limit' | 'buyQuark' | 'buyAsm';
export const FAIL_TEXT: Record<Fail, string> = {
  energy: '에너지가 모자란다', limit: '장치 한도가 찼다 (생성기 · 조립기)', tier: '이 화면에는 놓을 수 없다', occupied: '빈 칸이 아니다',
  cel: '천체 조립기에 재료가 들어 있어 철거할 수 없다', one: '천체 조립기는 판에 하나뿐이다',
  manual: '수동 장치는 판이 구역이 되기 전(공간 확장 2 전)에만 쓴다',
  locked: '아직 해금하지 않았다', stored: '보관함에 재료가 남아 있다',
  buyQuark: '무료 1대를 다 놓았다 — ‘수동 쿼크 생성기 확장’ 을 해금하면 더 놓는다', buyAsm: '무료 1대를 다 놓았다 — ‘핵자 조립기 확장’ 을 해금하면 더 놓는다',
};
/** 이 화면에 놓을 수 있는가. 칸 화면에는 기본 장치, 구역 화면에는 한 단 아래 구역만.
 *  천체 조립기는 크기에 맞는 화면에만: 칸 크기는 칸 화면, N단 구역 크기는 (N+1)단 화면 (PRD 11.4) */
export function fitFail(g: Game, p: Place, d: Device): Fail | null {
  const t = tierAt(g, p);
  if (d.kind === 'celestial') return g.cel.k < CEL_COUNT && Math.max(1, t) === celViewTier(g.cel.k) ? null : 'tier';
  if (t <= 1) {
    if (d.kind === 'zone') return 'tier';
    // 수동 장치는 판이 구역이 되면 돌지 않는다 (ROADMAP 결정 10)
    return isManual(d.kind) && (!isMain(p) || g.stage >= 2) ? 'manual' : null;
  }
  return d.kind === 'zone' && d.design!.tier === t - 1 ? null : 'tier';
}
// ── 장치 한도 (PRD 4.1) ─────────────────────────────
/** 이 화면(칸 화면)의 장치 한도. 시작 판 · 1단 구역 모두 해금 트리의 장치 한도 (12 → … → 144). 구역 화면에는 한도가 없다 */
export function deviceLimit(g: Game, p: Place): number {
  return tierAt(g, p) <= 1 ? g.stats.device_limit : Infinity;
}
/** 격자에 놓인, 한도에 세는 장치 수 */
export const limitedCount = (grid: Grid) => grid.cells.reduce((n, c) => n + (c && isLimited(c.kind) ? 1 : 0), 0);
/** 이 화면에 한도에 세는 장치를 몇 대 더 놓을 수 있는가 */
export const limitLeft = (g: Game, p: Place) => deviceLimit(g, p) - limitedCount(gridAt(g, p));

/** 칸 i 에 놓으면 차지하는 칸들. 판을 벗어나면 null */
export function footprint(grid: Grid, i: number, d: Device): number[] | null {
  if (!inBoard(dimOf(grid), i)) return null;
  // 큰 천체 조립기는 i 를 가운데로 한 꽃모양 (PRD 11.4)
  const R = flowerR(d.span);
  return R ? flower(dimOf(grid), i, R) : [i];
}
/** 칸 i 에 d 를 놓을 자리가 비었는가. 구역 크기 천체 조립기는 빈 구역 칸에도 놓는다 */
export function roomFor(grid: Grid, i: number, d: Device): boolean {
  if (d.kind === 'celestial' && !d.span && isEmptyZone(grid.cells[i]) && !coverOf(grid).has(i)) return true;
  const at = footprint(grid, i, d);
  return !!at && at.every((c) => isFreeCell(grid, c));
}

export function place(g: Game, p: Place, i: number, d: Device): Fail | null {
  const grid = gridAt(g, p);
  if (!canUse(g, d)) return 'locked';
  if (d.kind === 'celestial') {
    if (g.cel.k >= CEL_COUNT) return 'locked';
    if (findCel(g)) return 'one';
    const k = celSpan(g.cel.k);
    d = { kind: 'celestial', rot: 0, ...(k > 1 ? { span: k } : {}) };
  }
  if (!roomFor(grid, i, d)) return 'occupied';
  const bad = fitFail(g, p, d);
  if (bad) return bad;
  if (isLimited(d.kind) && limitLeft(g, p) < 1) return 'limit';
  const buy = buyFail(g, p, d);
  if (buy) return buy;
  const free = isFree(g, p, d), cost = placeCost(g, p, d);
  if (g.energy < cost) return 'energy';
  g.energy -= cost;
  const cells = grid.cells.slice();
  cells[i] = d;
  if (isMain(p)) { g.rt[i] = newRuntime(free); if (!g.built.includes(d.kind)) g.built.push(d.kind); }
  put(g, p, { ...grid, cells });
  return null;
}

/** 여럿을 함께 철거할 때 돌려받는 값. 오르는 장치는 마지막에 산 값부터 한 대씩 내려가며 — 사고 바로 철거하면 낸 만큼 돌아온다 */
export function refundAll(g: Game, p: Place, list: number[]): number {
  const grid = gridAt(g, p), back: Partial<Record<string, number>> = {};
  let sum = 0;
  for (const i of new Set(list.map((c) => anchorOf(grid, c)))) {
    const d = grid.cells[i];
    if (!d || (isMain(p) && g.rt[i]?.free)) continue;
    back[d.kind] = (back[d.kind] ?? 0) + 1;
    sum += unitPrice(g, p, d, -back[d.kind]!);
  }
  return sum;
}
export const refundOf = (g: Game, p: Place, i: number) => refundAll(g, p, [i]);
/** 철거. 구역 화면에서는 구역을 비운다 (안의 장치 가격 합을 돌려받는다).
 *  force 면 재료가 든 보관함도 비운다 — 구역은 돌면서 계속 쌓으니 먼저 비워 둘 수가 없다 (ROADMAP B34) */
export function remove(g: Game, p: Place, list: number[], force = false): Fail | null {
  if (!canDemolish(g.levels)) return 'locked';
  const grid = gridAt(g, p);
  const cells = grid.cells.slice();
  const gone = new Set<number>();
  let fail: Fail | null = null, back = 0;
  for (const i of new Set(list.map((c) => anchorOf(grid, c)))) {
    if (!cells[i]) continue;
    // 천체 조립기는 재료가 들어 있으면 구역째로도 비우지 않는다 (진행이 사라진다)
    if (hasCel(cells[i]) && celBlocked(g)) { fail = 'cel'; continue; }
    if (!force && (isMain(p) ? storeBlocked(g, i) : hasStorage(cells[i]!) && storeBlocked(g, p.path[0]))) { fail = 'stored'; continue; }
    cells[i] = null;
    gone.add(i);
  }
  if (!gone.size) return fail;
  back = refundAll(g, p, [...gone]);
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
  from = anchorOf(gridAt(g, p), from);
  return moveMany(g, p, [from], from, to);
};
/** 여럿을 한꺼번에 옮긴다: from 칸이 to 칸으로 가는 만큼 모두 같이 (육각 세 축 좌표로 더해 모양이 그대로다).
 *  판 밖으로 나가거나 남의 칸에 겹치면 하나도 옮기지 않는다. 구역은 옮기지 않는다 */
export { sidePt };
export function moveMany(g: Game, p: Place, list: number[], from: number, to: number): Fail | null {
  const grid = gridAt(g, p), n = dimOf(grid);
  if (!isCellLevel(g, p)) return 'tier';
  const sel = [...new Set(list.map((i) => anchorOf(grid, i)))].filter((i) => grid.cells[i]);
  const delta = cubeSub(toCube(n, to), toCube(n, from));
  if (!sel.length || (!delta.q && !delta.r)) return null;
  const map = new Map<number, number>();
  for (const i of sel) {
    const k = fromCube(n, cubeAdd(toCube(n, i), delta));
    if (k < 0) return 'occupied';
    map.set(i, k);
  }
  // 옮기는 장치들이 비우는 칸은 다시 써도 된다. 큰 장치는 차지하는 칸 모두를 본다
  const leaving = new Set(sel.flatMap((i) => footprint(grid, i, grid.cells[i]!) ?? [i]));
  for (const i of sel) {
    const at = footprint(grid, map.get(i)!, grid.cells[i]!);
    if (!at || at.some((c) => !leaving.has(c) && !isFreeCell(grid, c))) return 'occupied';
  }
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
  if (!d || (change.recipe && !canRecipe(g, change.recipe))) return;
  const cells = grid.cells.slice();
  cells[i] = { ...d, ...change };
  if (isMain(p) && change.recipe) g.rt[i]!.buf = {};
  put(g, p, { ...grid, cells });
}
/** 핵자 조립기가 만들 것: 양성자 · 중성자 중 하나로 고정하거나, 없으면 자동(재료가 오는 대로) (PRD 10.1) */
export function setHandPick(g: Game, p: Place, i: number, pick: Res | null) {
  const grid = gridAt(g, p), d = grid.cells[i];
  if (!d || d.kind !== 'manual_assembler') return;
  const cells = grid.cells.slice();
  const { recipe: _, ...rest } = d;
  cells[i] = pick ? { ...rest, recipe: pick } : rest;
  put(g, p, { ...grid, cells });
  if (isMain(p)) repackSlots(g, i);
}
/** 구역 · 천체 조립기는 돌지 않는다 (PRD 6.2). 60도씩. 보관함은 여섯 변 포트가 함께 돌고, 이어진 선도 따라간다 */
export const rotate = (g: Game, p: Place, list: number[]) => {
  for (const i of list) {
    const grid = gridAt(g, p), d = grid.cells[i];
    if (!d || d.kind === 'zone' || d.kind === 'celestial') continue;
    if (!isStore(d)) { modify(g, p, i, { rot: (d.rot + 1) % 6 }); continue; }
    const turn = <T,>(a: readonly T[]) => [a[5], a[0], a[1], a[2], a[3], a[4]];
    const cells = grid.cells.slice();
    cells[i] = { ...d, io: turn(ioOf(d)), outs: d.outs ? turn(d.outs) : undefined };
    put(g, p, { ...grid, cells, wires: grid.wires.map((w) => ({ ...w, port: w.to === i ? (w.port + 1) % 6 : w.port, out: w.from === i && w.out !== undefined ? (w.out + 1) % 6 : w.out })) });
  }
};
/** 보관함 한 변의 포트를 입력 · 출력 · 없음으로. 선이 이어진 포트는 바꾸지 않는다 (PRD 5.7) */
export function setIo(g: Game, p: Place, i: number, side: number, io: Io, res: Res | null = null): string | null {
  const grid = gridAt(g, p), d = grid.cells[i];
  if (!d || !isStore(d)) return null;
  const used = links(grid).some((l) => (l.to === i && l.port === side) || (l.from === i && l.out === side));
  const cur = ioOf(d)[side];
  if (used && cur !== io) return '선을 끊어야 바꾼다';
  const next = ioOf(d).slice(); next[side] = io;
  if (io === 'in' && next.filter((x) => x === 'in').length > 5) return null;
  const outs = (d.outs ?? [null, null, null, null, null, null]).slice(); outs[side] = io === 'out' ? res : null;
  const cells = grid.cells.slice();
  cells[i] = { ...d, io: next, outs: outs.some((x) => x) ? outs : undefined };
  put(g, p, { ...grid, cells });
  return null;
}
/** 구역 안에서 공급구가 받을 자원을 정한다. 가장 높은 단에는 공급구가 없다 */
export function setSupply(g: Game, p: Place, port: number, res: Res | null) {
  if (isMain(p)) return;
  const grid = gridAt(g, p) as Design;
  const supply = grid.supply.slice();
  supply[port] = res;
  put(g, p, { ...grid, supply, wires: res ? grid.wires : grid.wires.filter((w) => w.from !== supplyId(port)) });
}

// ── 선 ────────────────────────────────────────────
/** 출력 포트에서 입력 포트까지의 곧은 거리 */
function reach(grid: Grid, from: number, to: number, port: number, out?: number): number {
  const a = from >= 0 ? sidePt(grid, from, outSide(grid.cells[from]!, out)) : portPoint(dimOf(grid), from);
  const b = to >= 0 ? sidePt(grid, to, portSide(grid.cells[to]!, port)) : portPoint(dimOf(grid), to);
  return Math.hypot(a.x - b.x, a.y - b.y);
}
/** 받는 쪽을 바라보는 출력 포트 (보관함은 출력 변) */
export function bestOut(grid: Grid, from: number, to: number): number | undefined {
  const d = from >= 0 ? grid.cells[from] : null;
  if (!d) return undefined;
  const ports = outPorts(d);
  if (!ports.length) return undefined;
  const t = to >= 0 ? center(dimOf(grid), to) : portPoint(dimOf(grid), to);
  return ports.slice().sort((a, b) => { const p = sidePt(grid, from, outSide(d, a)), q = sidePt(grid, from, outSide(d, b)); return Math.hypot(p.x - t.x, p.y - t.y) - Math.hypot(q.x - t.x, q.y - t.y); })[0];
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
  if (isResult(to)) {
    const other = all.filter((l) => l.to === to).map((l) => resOf(l.from)).find((r) => r);
    return other && res && other !== res ? { error: `결과구 하나에는 한 종류만 나간다 (${RES_NAME[other]})` } : { port: 0 };
  }
  const dst = grid.cells[to];
  const ports = dst ? inPorts(dst) : [];
  if (!dst || !ports.length) return { error: '받는 입력이 없다' };
  if (dst.kind === 'assembler' && dst.recipe && res && !RECIPES[dst.recipe]![res]) return { error: `${RES_NAME[dst.recipe]} 조합법에 없는 재료다` };
  if (dst.kind === 'celestial' && res && (g.cel.k >= CEL_COUNT || celNeed(g.cel.k)[res] === undefined)) return { error: '이 천체의 재료가 아니다' };
  if (dst.kind === 'void_in') return { port: ports[0] };
  // 여러 종류를 한 입력에 섞어 받는다. 겨눈 포트가 없으면 가까운 쪽
  if (dst.kind === 'celestial' || isStore(dst)) return { port: ports.includes(prefer) ? prefer : ports.slice().sort((a, b) => reach(grid, from, to, a) - reach(grid, from, to, b))[0] };
  const left = ports.filter((q) => !linked.some((l) => l.port === q));
  if (!left.length) return { error: '이미 이어져 있다' };
  // 먼저 이어진 종류가 그 입력을 차지한다
  const feeds = (q: number) => all.filter((l) => l.to === to && l.port === q).map((l) => resOf(l.from) ?? (grid === g.main ? g.rt[to]!.lock[q] : null)).filter((r) => r);
  const ok = left.filter((q) => (dst.kind === 'zone' ? !res || dst.design!.supply[q] === res : true) && feeds(q).every((r) => r === res || (!res && handMade)));
  if (!ok.length) return { error: dst.kind === 'zone' ? '이 자원을 받는 공급이 없다' : '한 입력에는 같은 종류만 이을 수 있다' };
  if (ok.includes(prefer)) return { port: prefer };
  const free = ok.filter((q) => !all.some((l) => l.to === to && l.port === q)).sort((a, b) => reach(grid, from, to, a) - reach(grid, from, to, b));
  return { port: ok.find((q) => res && feeds(q).includes(res)) ?? free[0] ?? ok[0] };
}
/** 이을 선 (아직 판에 넣지 않는다). out: 선이 나갈 출력 포트(보관함은 변). 없으면 받는 쪽을 바라보는 것 */
export function planWire(g: Game, p: Place, from: number, to: number, prefer = -1, out?: number): Wire | string {
  const grid = gridAt(g, p);
  const r = pickPort(g, grid, from, to, prefer);
  if ('error' in r) return r.error;
  const src = from >= 0 ? grid.cells[from] : null;
  const ports = src ? outPorts(src) : [];
  const o = out !== undefined && ports.includes(out) ? out : bestOut(grid, from, to);
  return { from, to, port: r.port, ...(o !== undefined && o !== 0 ? { out: o } : src && isStore(src) && o !== undefined ? { out: o } : {}) };
}
/** 잇는다. 선은 칸을 차지하지 않고 장치 사이 틈을 따라간다 (PRD 5.4) */
export function connect(g: Game, p: Place, from: number, to: number, prefer = -1, out?: number): string | null {
  const grid = gridAt(g, p);
  const w = planWire(g, p, from, to, prefer, out);
  if (typeof w === 'string') return w;
  put(g, p, { ...grid, wires: [...grid.wires, w] });
  return null;
}
const sameWire = (a: Wire, b: Wire) => a.from === b.from && a.to === b.to && a.port === b.port && (a.out ?? 0) === (b.out ?? 0);
export function disconnect(g: Game, p: Place, w: Wire) {
  const grid = gridAt(g, p);
  put(g, p, { ...grid, wires: grid.wires.filter((x) => !sameWire(x, w)) });
  if (isMain(p)) g.flights = g.flights.filter((f) => !(f.from === w.from && f.to === w.to && f.port === w.port));
}
/** 아직 이어지지 않은 출력을 모두 결과로 잇는다 */
export function connectRest(g: Game, p: Place): number {
  let n = 0;
  const used = new Set(links(gridAt(g, p)).map((l) => l.from));
  // 결과구 셋 가운데 이을 수 있는 첫 곳
  gridAt(g, p).cells.forEach((d, i) => { if (d && hasOutput(d) && !used.has(i) && [0, 1, 2].some((k) => connect(g, p, i, resultId(k)) === null)) n++; });
  return n;
}

// ── 복사 · 붙여넣기 ──────────────────────────────────
/** 칸 자리는 첫 칸에서 잰 육각 세 축 좌표 (dq, dr). w · h 는 그림자 글자를 놓을 대략의 크기 */
export interface Clip { w: number; h: number; cells: { dq: number; dr: number; d: Device }[]; wires: Wire[] }
/** 천체 조립기는 복사되지 않는다 (판에 하나뿐, PRD 11.3) */
export function copy(grid: Grid, list: number[]): Clip | null {
  const n = dimOf(grid), w = grid.size, sel = list.filter((i) => grid.cells[i] && grid.cells[i]!.kind !== 'celestial').sort((a, b) => a - b);
  if (!sel.length) return null;
  const o = toCube(n, sel[0]), xs = sel.map((i) => i % w), ys = sel.map((i) => Math.floor(i / w));
  const at = new Map(sel.map((i, k) => [i, k]));
  // 칸 번호 대신 목록 순서로 적는다. 테두리 포트(음수)는 그대로 둔다
  const kept = grid.wires.filter((w) => (at.has(w.from) || w.from < 0) && (at.has(w.to) || w.to < 0) && (at.has(w.from) || at.has(w.to)));
  return {
    w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1,
    cells: sel.map((i) => { const c = cubeSub(toCube(n, i), o); return { dq: c.q, dr: c.r, d: grid.cells[i]! }; }),
    wires: kept.map((w) => ({ ...w, from: at.get(w.from) ?? w.from, to: at.get(w.to) ?? w.to })),
  };
}
/** 칸 i 에 붙이면 놓이는 칸들 (판 밖은 -1) */
export const clipCells = (c: Clip, size: Dim, i: number) => c.cells.map((k) => (i < 0 ? -1 : fromCube(size, cubeAdd(toCube(size, i), { q: k.dq, r: k.dr }))));
/** 붙여넣는 값. 오르는 장치는 한 대씩 사는 것처럼 차례로 오른다 */
export function clipCost(g: Game, p: Place, c: Clip): number {
  const more: Partial<Record<string, number>> = {};
  return c.cells.reduce((s, k) => { const n = more[k.d.kind] ?? 0; more[k.d.kind] = n + 1; return s + unitPrice(g, p, k.d, n); }, 0);
}
/** 붙여넣으면 한도를 몇 대 넘는가. 0 이면 들어간다 */
export const clipOver = (g: Game, p: Place, c: Clip) => Math.max(0, c.cells.filter((k) => isLimited(k.d.kind)).length - limitLeft(g, p));
export function paste(g: Game, p: Place, c: Clip, i: number): Fail | null {
  const grid = gridAt(g, p), at = clipCells(c, dimOf(grid), i);
  if (at.some((k) => k < 0 || !isFreeCell(grid, k))) return 'occupied';
  if (c.cells.some((k) => !canUse(g, k.d))) return 'locked';
  const bad = c.cells.map((k) => fitFail(g, p, k.d)).find((f) => f);
  if (bad) return bad;
  if (clipOver(g, p, c)) return 'limit';
  // 붙여넣기는 늘 사서 놓는다: 확장 노드 전에는 수동 쿼크 생성기 · 핵자 조립기를 붙이지 못한다
  if (c.cells.some((k) => isQuarkHand(k.d.kind)) && !g.stats.manual_buy) return 'buyQuark';
  if (c.cells.some((k) => k.d.kind === 'manual_assembler') && !g.stats.hand_asm_buy) return 'buyAsm';
  const cost = clipCost(g, p, c);
  if (g.energy < cost) return 'energy';
  g.energy -= cost;
  const cells = grid.cells.slice();
  c.cells.forEach((k, m) => { cells[at[m]] = k.d; if (isMain(p)) { g.rt[at[m]] = newRuntime(); if (!g.built.includes(k.d.kind)) g.built.push(k.d.kind); } });
  const wires = c.wires.filter((w) => !isMain(p) || (w.from >= 0 && w.to >= 0))
    .map((w) => ({ ...w, from: w.from >= 0 ? at[w.from] : w.from, to: w.to >= 0 ? at[w.to] : w.to }));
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
  // 천체 조립기가 든 칸은 덮어쓰지 않는다 (판 전체 복사는 건너뛴다, PRD 11.3)
  if (hasCel(old)) return 'occupied';
  const bad = fitFail(g, p, src);
  if (bad) return bad;
  if (old && hasStorage(old) && !hasStorage(src) && storeBlocked(g, isMain(p) ? i : p.path[0])) return 'stored';
  return null;
}
/** 덮어쓴 칸의 선 · 상태를 맞춘다. 새 구역에 없는 공급 자리로 들어오던 선은 끊긴다 */
function settle(g: Game, p: Place, i: number, src: Device, wires: Wire[]): Wire[] {
  const ports = inPorts(src);
  if (isMain(p)) { const r = g.rt[i] ?? newRuntime(); r.buf = {}; g.rt[i] = r; }
  return wires.filter((w) => w.to !== i || ports.includes(w.port));
}
/** 구역 복사: 칸 i 에 붙인다. 찬 칸은 덮어쓰고 차액만 낸다 */
/** 복사 원본: 천체 조립기는 빼고 빈칸으로 (PRD 11.3) */
export const copySource = (d: Device): Device => (d.design && hasCel(d) ? { ...d, design: stripCel(d.design) } : d);
export function pasteZone(g: Game, p: Place, i: number, src: Device): Fail | null {
  src = copySource(src);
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
  const grid = gridAt(g, p), src = copySource(grid.cells[from]!);
  let empty = 0, over = 0, cost = 0, money = g.energy, fit = 0, fitCost = 0, stop = false;
  const cells: number[] = [];
  grid.cells.forEach((c, i) => {
    if (i === from || !inBoard(dimOf(grid), i) || sameZone(c, src) || overFail(g, p, c, i, src)) return;
    const k = zoneCost(g, p, i, src);
    if (isEmptyZone(c)) empty++; else over++;
    cost += k;
    if (!stop && money >= k) { money -= k; fit++; fitCost += k; cells.push(i); } else stop = true;
  });
  return { empty, over, cost, fit, fitCost, cells };
}
/** 판 전체 복사. 바꾼 칸 수를 돌려준다 */
export function fillZones(g: Game, p: Place, from: number): number {
  const grid = gridAt(g, p), raw = grid.cells[from];
  if (!raw || raw.kind !== 'zone') return 0;
  const src = copySource(raw);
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
export const coordName = (size: Dim, i: number) => { const w = dimW(size); return `${String.fromCharCode(65 + (i % w))}${Math.floor(i / w) + 1}`; };
