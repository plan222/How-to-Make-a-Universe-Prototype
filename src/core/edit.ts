// 판과 공간 왜곡 장치 안을 고치는 모든 동작. 놓인 장치는 부품마다 바로 내고 돌려받는다 (ROADMAP 결정 4).
import { GEN_RES, RECIPES, RES_NAME, isManual, type BasicKind, type Res } from './data';
import { analyze, outResAt } from './analysis';
import {
  RESULT, emptyDesign, fits, hasOutput, hasStar, hasStorage, inPorts, intern, links, outSide, portSide, price, supplyCell, supplyId, supplyPort,
  type Design, type Device, type Grid, type Wire,
} from './design';
import { envOf, newRuntime, refresh, storeBlocked, tierOf, type Blueprint, type Game } from './game';
import { canDemolish, kindUnlocked, recipeUnlocked } from './tree';

/** 열려 있는 곳. root 가 main 이면 path 는 메인 판 칸부터, 청사진이면 그 안의 칸부터다 */
export interface Place {
  root: 'main' | { bp: number; draft: Design };
  path: number[];
  /** 겹마다 직접 고쳤는가. 닫을 때 청사진에 반영할지 정한다 */
  dirty: boolean[];
}
export const mainPlace = (): Place => ({ root: 'main', path: [], dirty: [] });
export const isMain = (p: Place) => p.root === 'main' && p.path.length === 0;
export const isReal = (p: Place) => p.root === 'main';

export function gridAt(g: Game, p: Place, depth = p.path.length): Grid {
  let cur: Grid = p.root === 'main' ? g.main : p.root.draft;
  for (let i = 0; i < depth; i++) cur = cur.cells[p.path[i]]!.design!;
  return cur;
}
/** 지금 열린 장치. 메인 판이거나 청사진 원본이면 null */
export const deviceAt = (g: Game, p: Place, depth = p.path.length): Device | null =>
  depth === 0 ? null : gridAt(g, p, depth - 1).cells[p.path[depth - 1]];

function put(g: Game, p: Place, next: Grid) {
  const rebuild = (cur: Grid, i: number): Grid => {
    if (i === p.path.length) return cur.tier === undefined ? next : intern(next as Design);
    const cells = cur.cells.slice(), c = cells[p.path[i]]!;
    cells[p.path[i]] = { ...c, design: rebuild(c.design!, i + 1) as Design };
    const grid = { ...cur, cells };
    return cur.tier === undefined ? grid : intern(grid as Design);
  };
  if (p.root === 'main') g.main = rebuild(g.main, 0);
  else p.root.draft = rebuild(p.root.draft, 0) as Design;
  // 청사진과 이어지지 않은 겹은 바깥 겹의 일부다
  for (let d = layers(p) - 1; d >= 0; d--) { p.dirty[d] = true; if (bpOf(g, linkedBp(g, p, d))) break; }
  if (p.root === 'main') refresh(g);
}
/** 열린 창의 수 */
export const layers = (p: Place) => (p.root === 'main' ? p.path.length : p.path.length + 1);
/** d 번째 창(바깥부터)이 이어진 청사진 */
export function linkedBp(g: Game, p: Place, d: number): number | undefined {
  if (p.root === 'main') return deviceAt(g, p, d + 1)?.bp;
  return d === 0 ? p.root.bp : deviceAt(g, p, d)?.bp;
}

export function canUse(g: Game, d: Device): boolean {
  if (d.kind !== 'warp') return kindUnlocked(g.levels, d.kind as BasicKind) && (!d.recipe || recipeUnlocked(g.levels, d.recipe));
  return d.design!.tier <= tierOf(g);
}
/** 막힘 방지: 초반 장치 다섯은 판에 하나도 없으면 첫 1대가 무료 (ROADMAP A8) */
export const isFree = (g: Game, p: Place, d: Device) =>
  isMain(p) && ['manual_up', 'manual_down', 'manual_electron', 'manual_assembler', 'manual_storage'].includes(d.kind) && !g.main.cells.some((c) => c?.kind === d.kind);
export const placeCost = (g: Game, p: Place, d: Device) => (!isReal(p) || isFree(g, p, d) ? 0 : price(d));

export type Fail = 'energy' | 'tier' | 'occupied' | 'locked' | 'stored';
export const FAIL_TEXT: Record<Fail, string> = {
  energy: '에너지가 모자란다', tier: '이 안에는 넣을 수 없는 장치다', occupied: '빈 칸이 아니다',
  locked: '아직 해금하지 않았다', stored: '보관함에 재료가 남아 있다',
};

export function place(g: Game, p: Place, i: number, d: Device): Fail | null {
  const grid = gridAt(g, p);
  if (!canUse(g, d)) return 'locked';
  if (grid.cells[i]) return 'occupied';
  if (!fits(grid, d)) return 'tier';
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
  return !d || !isReal(p) || (isMain(p) && g.rt[i]!.free) ? 0 : price(d);
};
export function remove(g: Game, p: Place, list: number[]): Fail | null {
  if (!canDemolish(g.levels)) return 'locked';
  const grid = gridAt(g, p);
  const cells = grid.cells.slice();
  const gone = new Set<number>();
  let fail: Fail | null = null, back = 0;
  for (const i of list) {
    if (!cells[i]) continue;
    if (isMain(p) ? storeBlocked(g, i) : isReal(p) && hasStorage(cells[i]!) && storeBlocked(g, p.path[0])) { fail = 'stored'; continue; }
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
  if (isReal(p) && !isMain(p) && !hasStar(g.main.cells[p.path[0]]!)) g.rt[p.path[0]]!.star = 0;
  return fail;
}

/** 장치를 빈 칸으로 옮긴다. 값이 들지 않고, 이어진 선과 안에 든 것도 따라간다 */
export const move = (g: Game, p: Place, from: number, to: number): Fail | null => {
  const n = gridAt(g, p).size;
  return moveMany(g, p, [from], (to % n) - (from % n), Math.floor(to / n) - Math.floor(from / n));
};
/** 여럿을 같은 간격만큼 한꺼번에 옮긴다. 판 밖으로 나가거나 남의 칸에 겹치면 하나도 옮기지 않는다 */
export function moveMany(g: Game, p: Place, list: number[], dx: number, dy: number): Fail | null {
  const grid = gridAt(g, p), n = grid.size;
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

/** 회전 · 조합법 · 꺼낼 자원 변경. 값이 들지 않는다 */
export function modify(g: Game, p: Place, i: number, change: Partial<Pick<Device, 'rot' | 'recipe' | 'res'>>) {
  const grid = gridAt(g, p), d = grid.cells[i];
  if (!d || (change.recipe && !recipeUnlocked(g.levels, change.recipe))) return;
  const cells = grid.cells.slice();
  cells[i] = { ...d, ...change };
  if (isMain(p) && change.recipe) g.rt[i]!.buf = {};
  put(g, p, { ...grid, cells });
}
export const rotate = (g: Game, p: Place, list: number[]) => {
  for (const i of list) { const d = gridAt(g, p).cells[i]; if (d) modify(g, p, i, { rot: (d.rot + 1) % 4 }); }
};
export function setSupply(g: Game, p: Place, port: number, res: Res | null) {
  const grid = gridAt(g, p) as Design;
  if (grid.tier === undefined) return;
  const supply = grid.supply.slice();
  supply[port] = res;
  put(g, p, { ...grid, supply, wires: res ? grid.wires : grid.wires.filter((w) => w.from !== supplyId(port)) });
  if (isReal(p) && p.path.length === 1) g.rt[p.path[0]]!.buf = {};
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
  const ok = left.filter((q) => (dst.kind === 'warp' ? !res || dst.design!.supply[q] === res : true) && feeds(q).every((r) => r === res || (!res && handMade)));
  if (!ok.length) return { error: dst.kind === 'warp' ? '이 자원을 받는 공급이 없다' : '한 입력에는 같은 종류만 이을 수 있다' };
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
export const clipCost = (p: Place, c: Clip) => (isReal(p) ? c.cells.reduce((s, k) => s + price(k.d), 0) : 0);
export function paste(g: Game, p: Place, c: Clip, x: number, y: number): Fail | null {
  const grid = gridAt(g, p), at = clipCells(c, grid.size, x, y);
  if (at.some((i) => i < 0 || grid.cells[i])) return 'occupied';
  if (c.cells.some((k) => !fits(grid, k.d))) return 'tier';
  if (c.cells.some((k) => !canUse(g, k.d))) return 'locked';
  const cost = clipCost(p, c);
  if (g.energy < cost) return 'energy';
  g.energy -= cost;
  const cells = grid.cells.slice();
  c.cells.forEach((k, n) => { cells[at[n]] = k.d; if (isMain(p)) { g.rt[at[n]] = newRuntime(); if (!g.built.includes(k.d.kind)) g.built.push(k.d.kind); } });
  const wires = c.wires.filter((w) => grid.tier !== undefined || (w.from >= 0 && w.to >= 0))
    .map((w) => ({ from: w.from >= 0 ? at[w.from] : w.from, to: w.to >= 0 ? at[w.to] : w.to, port: w.port }));
  put(g, p, { ...grid, cells, wires: [...grid.wires, ...wires] });
  return null;
}

// ── 청사진 ────────────────────────────────────────
export const blankWarp = (g: Game, tier: number): Device => ({ kind: 'warp', rot: 0, design: emptyDesign(tier, g.stats.warp_interior_size) });
export const bpOf = (g: Game, id: number | undefined): Blueprint | undefined => g.blueprints.find((b) => b.id === id);
export const bpDevice = (b: Blueprint): Device => ({ kind: 'warp', rot: 0, design: b.design, bp: b.id });

/** 이어진 청사진의 최신 설계로 바꾼 장치. only 를 주면 그 청사진만 바꾼다 */
export function latest(g: Game, d: Device, only?: number): Device {
  const done = new Map<Design, Design>();
  const walk = (x: Device): Device => {
    if (!x.design) return x;
    const b = bpOf(g, x.bp);
    if (b && (only === undefined || only === b.id)) return b.design === x.design ? x : { ...x, design: b.design };
    const y = inside(x.design);
    return y === x.design ? x : { ...x, design: y };
  };
  const inside = (x: Design): Design => {
    let hit = done.get(x);
    if (!hit) {
      const cells = x.cells.map((c) => c && walk(c));
      done.set(x, (hit = cells.some((c, i) => c !== x.cells[i]) ? intern({ ...x, cells }) : x));
    }
    return hit;
  };
  return walk(d);
}
export const isOutdated = (g: Game, d: Device) => !!d.design && latest(g, d) !== d;

/** 메인 판 전체(안쪽까지)에서 이 청사진으로 놓인 수와 구버전 수 */
export function countPlaced(g: Game, id: number): { total: number; old: number } {
  const b = bpOf(g, id)!;
  const memo = new Map<Design, [number, number]>();
  const inside = (d: Design): [number, number] => {
    let hit = memo.get(d);
    if (!hit) { hit = [0, 0]; for (const c of d.cells) if (c?.design) { const [t, o] = one(c); hit[0] += t; hit[1] += o; } memo.set(d, hit); }
    return hit;
  };
  const one = (c: Device): [number, number] => {
    const [t, o] = inside(c.design!);
    return c.bp === id ? [t + 1, o + (c.design === b.design ? 0 : 1)] : [t, o];
  };
  let total = 0, old = 0;
  for (const c of g.main.cells) if (c?.design) { const [t, o] = one(c); total += t; old += o; }
  return { total, old };
}

/** 구버전을 새 설계로 바꾸는 차액. 음수면 돌려받는다 */
export function upgradeCost(g: Game, list: number[], only?: number): number {
  return list.reduce((s, i) => { const d = g.main.cells[i]; return d?.design ? s + price(latest(g, d, only)) - price(d) : s; }, 0);
}
export function upgrade(g: Game, list: number[], only?: number): Fail | null {
  const cost = upgradeCost(g, list, only);
  if (g.energy < cost) return 'energy';
  const cells = g.main.cells.slice();
  for (const i of list) {
    const d = cells[i];
    if (!d?.design) continue;
    const next = latest(g, d, only);
    if (next === d) continue;
    if (storeBlocked(g, i) && !hasStorage(next)) return 'stored';
    cells[i] = next;
  }
  g.energy -= cost;
  cells.forEach((c, i) => { if (c !== g.main.cells[i]) { g.rt[i]!.buf = {}; if (!hasStar(c!)) g.rt[i]!.star = 0; } });
  g.main = { ...g.main, cells };
  refresh(g);
  return null;
}
export const allCells = (g: Game) => g.main.cells.map((_, i) => i);

function setBlueprint(g: Game, b: Blueprint, design: Design) {
  b.design = design;
  // 이 청사진을 품은 설계도 새 것을 쓴다 (PRD 6.6). 단계가 낮은 것부터 고치면 한 번에 끝난다
  for (const o of g.blueprints.slice().sort((x, y) => x.design.tier - y.design.tier)) {
    if (o.id === b.id) continue;
    const cells = o.design.cells.map((c) => c && latest(g, c));
    if (cells.some((c, i) => c !== o.design.cells[i])) o.design = intern({ ...o.design, cells });
  }
}
/** 열린 창의 d 번째 겹부터 안쪽을 청사진에 반영한다. 구버전이 생긴 청사진 id 를 돌려준다 */
export function commit(g: Game, p: Place, d = 0): number[] {
  const changed: number[] = [];
  for (let k = layers(p) - 1; k >= d; k--) {
    if (!p.dirty[k]) continue;
    p.dirty[k] = false;
    const b = bpOf(g, linkedBp(g, p, k));
    if (!b) continue;
    const grid = gridAt(g, p, p.root === 'main' ? k + 1 : k) as Design;
    const cells = grid.cells.map((c) => c && latest(g, c));
    const design = cells.some((c, i) => c !== grid.cells[i]) ? intern({ ...grid, cells }) : grid;
    if (design === b.design) continue;
    setBlueprint(g, b, design);
    changed.push(b.id);
    if (p.root !== 'main') {
      const dr = p.root.draft, next = dr.cells.map((c) => c && latest(g, c));
      if (next.some((c, i) => c !== dr.cells[i])) p.root.draft = intern({ ...dr, cells: next });
    }
  }
  for (const id of changed) {
    const { old } = countPlaced(g, id);
    if (old > 0) g.events.push({ type: 'outdated', name: bpOf(g, id)!.name, count: old });
  }
  return changed.filter((id) => countPlaced(g, id).old > 0);
}

/** 열린 장치의 청사진 연결을 바꾼다. 설계는 그대로라 값이 들지 않는다 */
function relink(g: Game, p: Place, bp: number | undefined) {
  const k = p.path.length - 1;
  const outer: Place = { ...p, path: p.path.slice(0, -1), dirty: p.dirty.slice(0, -1) };
  const grid = gridAt(g, outer), cells = grid.cells.slice();
  const { bp: _, ...rest } = cells[p.path[k]]!;
  cells[p.path[k]] = bp === undefined ? rest : { ...rest, bp };
  put(g, outer, { ...grid, cells });
  outer.dirty.forEach((v, i) => { p.dirty[i] = v; });
  p.root = outer.root;
  p.dirty[layers(p) - 1] = false;
}
export function saveBlueprint(g: Game, p: Place, name: string): Blueprint {
  const b: Blueprint = { id: g.nextBp++, name, design: gridAt(g, p) as Design };
  g.blueprints.push(b);
  relink(g, p, b.id);
  return b;
}
export const detach = (g: Game, p: Place) => relink(g, p, undefined);
export function renameBlueprint(g: Game, id: number, name: string) {
  const b = bpOf(g, id);
  if (b && name.trim()) b.name = name.trim();
}
/** 칸 i 의 공간 왜곡 장치를 청사진대로 바꾼 값. 음수면 돌려받는다 */
export function applyCost(g: Game, p: Place, i: number, id: number): number {
  const d = gridAt(g, p).cells[i], b = bpOf(g, id);
  return d && b && isReal(p) ? price(bpDevice(b)) - price(d) : 0;
}
/** 놓인 공간 왜곡 장치를 청사진대로 바꾼다. 차액만 내거나 돌려받는다 */
export function applyBlueprint(g: Game, p: Place, i: number, id: number): Fail | null {
  const grid = gridAt(g, p), d = grid.cells[i], b = bpOf(g, id);
  if (!d || d.kind !== 'warp' || !b) return null;
  const next: Device = { ...bpDevice(b), rot: d.rot };
  if (!canUse(g, next)) return 'locked';
  if (!fits(grid, next)) return 'tier';
  const cost = applyCost(g, p, i, id);
  if (g.energy < cost) return 'energy';
  if (isMain(p) ? storeBlocked(g, i) && !hasStorage(next) : isReal(p) && hasStorage(d) && storeBlocked(g, p.path[0])) return 'stored';
  g.energy -= cost;
  const cells = grid.cells.slice();
  cells[i] = next;
  // 새 설계에 없는 입력 자리로 들어오던 선은 끊는다
  const ports = inPorts(next);
  const wires = grid.wires.filter((w) => w.to !== i || ports.includes(w.port));
  if (isMain(p)) { g.rt[i]!.buf = {}; if (!hasStar(next)) g.rt[i]!.star = 0; }
  put(g, p, { ...grid, cells, wires });
  if (isReal(p) && !isMain(p) && !hasStar(g.main.cells[p.path[0]]!)) g.rt[p.path[0]]!.star = 0;
  return null;
}
/** 청사진만 지운다. 놓인 장치는 이어진 청사진이 없는 장치로 남는다 */
export const deleteBlueprint = (g: Game, id: number) => { g.blueprints = g.blueprints.filter((b) => b.id !== id); };

/** 기본 이름: 결과물 + "생성기" (PRD 6.4) */
export function defaultName(g: Game, d: Design): string {
  const env = envOf(g);
  const r = analyze(d, env).outRes;
  return r ? `${RES_NAME[r]} 생성기` : hasStar({ kind: 'warp', rot: 0, design: d }) ? '항성 장치' : `${d.tier}단계 장치`;
}
