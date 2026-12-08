import {
  BASIC_STORAGE_CAP, CLICK_INTERVAL, MAIN_SIZE, MAKE_ENERGY, START_QUARKS, MANUAL_TIME, RECIPES, RECIPE_IDS, STAR_GOAL, GEN_RES, isManual, isManualGen,
  type Amounts, type CostRes, type Res, type Stats,
} from './data';
import { addAmounts, analyze, evaluate, type Env, type GridResult } from './analysis';
import { emptyGrid, expandDesign, hasStar, hasStorage, links, type Design, type Device, type Grid } from './design';
import { NODE, computeStats, levelOf, maxTier, nextCost, recipeUnlocked, requirementsMet, NODES, type Levels } from './tree';

/** 메인 판에 놓인 장치 하나의 살아 있는 상태 */
export interface Runtime {
  free: boolean;
  /** 수동 장치가 만들어 쌓아 둔 낱개 */
  queue: Res[];
  /** 만드는 중이면 지난 시간(초), 아니면 -1 */
  making: number;
  /** 수동 생성기에 예약한 수. 만드는 중인 것도 센다 */
  orders: number;
  /** 조립기가 만드는 중인 것. 재료는 이미 홈에서 빠졌다 */
  crafting: Res | null;
  /** 수동 조립기 홈에 든 재료 */
  slots: Res[];
  /** 자동 흐름에서 수동 조립기로 들어오는 중인, 아직 한 개가 안 된 양 */
  part: Amounts;
  /** 자동 장치가 낱개로 받아 둔 재료 */
  buf: Record<string, number>;
  /** 보관함 내용물. 공간 왜곡 장치는 안에 든 보관함 전체의 합 (ROADMAP A5) */
  store: Amounts;
  /** 항성 조립기에 든 수소 */
  star: number;
  wait: number;
  turn: number;
}
export interface Flight { from: number; to: number; port: number; res: Res; t: number }
/** 판 위를 떠다니는 쿼크. held 면 손에 잡혀 있다 */
export interface Loose { res: Res; x: number; y: number; vx: number; vy: number; held?: boolean }
export interface Blueprint { id: number; name: string; design: Design }

export type GameEvent =
  | { type: 'unlock'; node: string }
  | { type: 'register'; res: Res }
  | { type: 'made'; cell: number; res: Res; energy: number }
  | { type: 'boost'; cell: number; amount: number }
  | { type: 'voidFull' }
  | { type: 'outdated'; name: string; count: number }
  | { type: 'ending' };

export interface Game {
  energy: number;
  levels: Levels;
  main: Grid;
  rt: (Runtime | null)[];
  flights: Flight[];
  loose: Loose[];
  void: Amounts;
  blueprints: Blueprint[];
  nextBp: number;
  registered: Res[];
  pinned: string | null;
  time: number;
  endedAt: number | null;
  // 아래는 저장하지 않는다
  stats: Stats;
  voidFull: boolean;
  last: GridResult;
  /** 손으로 만들어 버는 초당 에너지 (최근 평균) */
  handIncome: number;
  /** 클릭 강화가 다시 발동할 때까지 남은 시간 */
  clickWait: number;
  events: GameEvent[];
}

export const newRuntime = (free = false): Runtime => ({
  free, queue: [], making: -1, orders: 0, crafting: null, slots: [], part: {}, buf: {}, store: {}, star: 0, wait: 0, turn: 0,
});

/** 시작 조립기 자리 (판 가운데) */
export const START_CELL = 45;

export function newGame(): Game {
  const main = emptyGrid(MAIN_SIZE), cells = main.cells.slice();
  cells[START_CELL] = { kind: 'manual_assembler', rot: 0 };
  const list: Res[] = (Object.entries(START_QUARKS) as [Res, number][]).flatMap(([r, n]) => Array<Res>(n).fill(r));
  // 조립기를 둘러싸고 고르게 흩어 놓는다. 7 은 15 와 서로소라 두 색이 섞인다
  const loose = list.map((res, i): Loose => {
    const k = (i * 7) % list.length, a = k * 2.39996, d = 1.6 + 2.7 * Math.sqrt(k / list.length), v = a * 3 + 1;
    return { res, x: 5.5 + Math.cos(a) * d, y: 4.5 + Math.sin(a) * d * 0.95, vx: Math.cos(v) * 0.3, vy: Math.sin(v) * 0.3 };
  });
  return makeGame({ main: { ...main, cells }, rt: cells.map((c) => (c ? newRuntime(true) : null)), loose });
}
export function makeGame(p: Partial<Game>): Game {
  const main = p.main ?? emptyGrid(MAIN_SIZE);
  const g: Game = {
    energy: 0, levels: {}, main, rt: main.cells.map((c) => (c ? newRuntime() : null)), flights: [], loose: [], void: {},
    blueprints: [], nextBp: 1, registered: [], pinned: null, time: 0, endedAt: null,
    voidFull: false, last: null as unknown as GridResult, handIncome: 0, clickWait: 0, events: [], ...p,
    // 다른 게임을 펼쳐 넣어도 수치는 늘 레벨에서 나온다
    stats: computeStats(p.levels ?? {}),
  };
  refresh(g);
  return g;
}
export const envOf = (g: Game): Env => ({ ...g.stats, voidFull: g.voidFull });
export const voidTotal = (g: Game) => Object.values(g.void).reduce((s, x) => s + x, 0);

/** 공허주머니 + 모든 보관함 (PRD 9.3) */
export function owned(g: Game, r: Res): number {
  return g.rt.reduce((s, x) => s + (x?.store[r] ?? 0), g.void[r] ?? 0);
}

export const storeTotal = (rt: Runtime) => Object.values(rt.store).reduce((s, x) => s + x, 0);

// ── 낱개 ──────────────────────────────────────────
const HAND_RECIPES = RECIPE_IDS.filter((r) => Object.values(RECIPES[r]!).reduce((s, n) => s + n, 0) <= 3);
const countOf = (items: Res[]): Amounts => { const c: Amounts = {}; for (const r of items) c[r] = (c[r] ?? 0) + 1; return c; };
/** 홈에 든 재료로 완성되는 조합법 */
export function slotRecipe(g: Game, slots: Res[]): Res | null {
  const c = countOf(slots);
  return HAND_RECIPES.find((r) => recipeUnlocked(g.levels, r) && Object.keys(c).length === Object.keys(RECIPES[r]!).length
    && Object.entries(RECIPES[r]!).every(([k, n]) => c[k as Res] === n)) ?? null;
}
/** 이 재료들을 담는 조합법이 하나라도 있는가. 엉뚱한 재료로 홈이 막히는 것을 막는다 */
const slotsUsable = (g: Game, slots: Res[]) => {
  const c = countOf(slots);
  return HAND_RECIPES.some((r) => recipeUnlocked(g.levels, r) && Object.entries(c).every(([k, n]) => (RECIPES[r]![k as Res] ?? 0) >= n));
};

/** 낱개 하나를 받을 수 있는가. 날아오는 중인 것도 자리를 차지한다 */
export function acceptsItem(g: Game, cell: number, res: Res, port = -1): boolean {
  const d = g.main.cells[cell], rt = g.rt[cell];
  if (!d || !rt) return false;
  const coming = g.flights.filter((f) => f.to === cell);
  switch (d.kind) {
    case 'manual_assembler':
      return slotsUsable(g, [...rt.slots, ...coming.map((f) => f.res), res]);
    case 'assembler': {
      const need = d.recipe && RECIPES[d.recipe]![res];
      return !!need && (rt.buf[res] ?? 0) + coming.filter((f) => f.res === res).length + 1 <= need * 2;
    }
    case 'void_in': return voidTotal(g) + g.flights.length + 1 <= g.stats.void_capacity;
    case 'storage': return true;
    case 'manual_storage': return storeTotal(rt) + coming.length + 1 <= BASIC_STORAGE_CAP;
    case 'star': return res === 'hydrogen';
    case 'warp': {
      const p = port >= 0 ? port : d.design!.supply.indexOf(res);
      return p >= 0 && d.design!.supply[p] === res && (rt.buf[`p${p}`] ?? 0) < 10;
    }
    default: return false;
  }
}
export function giveItem(g: Game, cell: number, res: Res, port = -1) {
  const d = g.main.cells[cell]!, rt = g.rt[cell]!;
  const inc = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
  if (d.kind === 'manual_assembler') rt.slots.push(res);
  else if (d.kind === 'assembler') inc(rt.buf, res);
  else if (d.kind === 'void_in') addAmounts(g.void, { [res]: 1 }, 1);
  else if (d.kind === 'storage' || d.kind === 'manual_storage') addAmounts(rt.store, { [res]: 1 }, 1);
  else if (d.kind === 'star') rt.star += 1;
  else if (d.kind === 'warp') inc(rt.buf, `p${port >= 0 ? port : d.design!.supply.indexOf(res)}`);
}
/** 쿼크를 예약한다. 한 번에 대기열 끝까지 채운다 */
export function startMaking(g: Game, cell: number): boolean {
  const d = g.main.cells[cell], rt = g.rt[cell];
  if (!d || !rt || !isManualGen(d.kind)) return false;
  const orders = Math.min(g.stats.make_queue, g.stats.output_queue - rt.queue.length);
  if (orders <= rt.orders) return false;
  rt.orders = orders;
  if (rt.making < 0) rt.making = 0;
  return true;
}
/** 클릭 강화: 일하는 수동 장치를 누르면 그만큼 빨리 끝난다 */
export function boost(g: Game, cell: number): boolean {
  const rt = g.rt[cell];
  if (!rt || rt.making < 0 || g.stats.click_boost <= 0 || g.clickWait > 1e-9) return false;
  rt.making += g.stats.click_boost;
  g.clickWait = CLICK_INTERVAL;
  g.events.push({ type: 'boost', cell, amount: g.stats.click_boost });
  return true;
}
/** 쌓인 낱개를 손으로 옮긴다 */
export function dragItem(g: Game, from: number, index: number, to: number): boolean {
  const q = g.rt[from]?.queue;
  if (!q || index >= q.length || !acceptsItem(g, to, q[index])) return false;
  giveItem(g, to, q.splice(index, 1)[0]);
  return true;
}
/** 떠다니는 쿼크를 놓는다. 받는 장치 위가 아니면 놓은 자리에서 다시 떠다닌다 */
export function dropLoose(g: Game, l: Loose, x: number, y: number): boolean {
  l.held = false;
  const n = g.main.size, inside = x >= 0 && y >= 0 && x < n && y < n, cell = inside ? Math.floor(y) * n + Math.floor(x) : -1;
  if (cell >= 0 && g.main.cells[cell]) {
    if (!acceptsItem(g, cell, l.res)) return false;
    g.loose = g.loose.filter((o) => o !== l);
    giveItem(g, cell, l.res);
    return true;
  }
  l.x = Math.max(0.2, Math.min(n - 0.2, x));
  l.y = Math.max(0.2, Math.min(n - 0.2, y));
  return true;
}
function tickLoose(g: Game, dt: number) {
  const n = g.main.size, r = 0.18;
  const solid = (x: number, y: number) => x < r || y < r || x > n - r || y > n - r || !!g.main.cells[Math.floor(y) * n + Math.floor(x)];
  for (const l of g.loose) {
    if (l.held) continue;
    // 장치에 부딪히면 튕긴다. 이미 장치 밑에 있으면 그대로 빠져나오게 둔다
    const stuck = solid(l.x, l.y);
    const nx = l.x + l.vx * dt, ny = l.y + l.vy * dt;
    if (!stuck && solid(nx, l.y)) l.vx = -l.vx; else l.x = nx;
    if (!stuck && solid(l.x, ny)) l.vy = -l.vy; else l.y = ny;
    if (l.x < r) l.vx = Math.abs(l.vx); else if (l.x > n - r) l.vx = -Math.abs(l.vx);
    if (l.y < r) l.vy = Math.abs(l.vy); else if (l.y > n - r) l.vy = -Math.abs(l.vy);
  }
}

function register(g: Game, res: Res) {
  if (g.registered.includes(res)) return;
  g.registered.push(res);
  g.events.push({ type: 'register', res });
}

function takeItem(rt: Runtime, res: Res) {
  const k = rt.queue.indexOf(res);
  if (k >= 0) { rt.queue.splice(k, 1); return; }
  rt.store[res] = rt.store[res]! - 1;
  if (rt.store[res]! < 1e-9) delete rt.store[res];
}

function tickManual(g: Game, dt: number): number {
  let earned = 0;
  const interval = 1 / g.stats.carry_rate, cap = g.stats.output_queue;
  g.main.cells.forEach((d, i) => {
    if (!d || !isManual(d.kind)) return;
    const rt = g.rt[i]!;
    if (rt.making < 0 && rt.queue.length < cap) {
      const ready = d.kind === 'manual_assembler' ? slotRecipe(g, rt.slots) : null;
      if (ready) { rt.crafting = ready; rt.slots = []; rt.making = 0; } else if (rt.orders > 0) rt.making = 0;
    }
    if (rt.making >= 0) {
      rt.making += dt;
      if (rt.making >= MANUAL_TIME - 1e-9) {
        rt.making = -1;
        const res = GEN_RES[d.kind] ?? rt.crafting;
        rt.orders = Math.max(0, rt.orders - 1);
        rt.crafting = null;
        if (res) {
          rt.queue.push(res);
          const e = MAKE_ENERGY[res] ?? 0;
          earned += e;
          register(g, res);
          g.events.push({ type: 'made', cell: i, res, energy: e });
        }
      }
    }
    rt.wait = Math.max(0, rt.wait - dt);
    if (rt.wait > 0) return;
    const items = d.kind === 'manual_storage' ? (Object.keys(rt.store) as Res[]).filter((r) => rt.store[r]! >= 1 - 1e-9) : [...new Set(rt.queue)];
    if (!items.length) return;
    const out = links(g.main).filter((l) => l.from === i);
    for (let k = 0; k < out.length; k++) {
      const l = out[(rt.turn + k) % out.length];
      const res = items.find((r) => acceptsItem(g, l.to, r, l.port));
      if (!res) continue;
      takeItem(rt, res);
      g.flights.push({ from: i, to: l.to, port: l.port, res, t: 0 });
      rt.turn = (rt.turn + k + 1) % out.length;
      rt.wait = interval;
      break;
    }
  });
  g.flights = g.flights.filter((f) => {
    f.t += dt / interval;
    if (f.t < 1) return true;
    giveItem(g, f.to, f.res, f.port);
    return false;
  });
  return earned;
}

/** 판의 흐름을 다시 구한다 */
export function refresh(g: Game, dt = 0.05) {
  const room = g.stats.void_capacity - voidTotal(g);
  const was = g.voidFull;
  g.voidFull = room < g.stats.void_capacity * (was ? 0.02 : 0.001);
  if (g.voidFull && !was && g.last) g.events.push({ type: 'voidFull' });
  g.last = evaluate(g.main, envOf(g), undefined, {
    dt, voidStock: g.void, voidRoom: Math.max(0, room),
    store: (c) => g.rt[c]!.store,
    buf: (c) => g.rt[c]!.buf,
    manualWants: (c) => {
      const rt = g.rt[c]!, w: Amounts = {};
      for (const r of new Set(HAND_RECIPES.flatMap((x) => Object.keys(RECIPES[x]!) as Res[]))) {
        if (acceptsItem(g, c, r)) w[r] = Math.max(0, 1 - (rt.part[r] ?? 0)) / dt;
      }
      return w;
    },
  });
}

export function tick(g: Game, dt: number) {
  g.time += dt;
  g.clickWait = Math.max(0, g.clickWait - dt);
  tickLoose(g, dt);
  const hand = tickManual(g, dt);
  refresh(g, dt);
  const res = g.last;
  g.energy += hand + res.fx.energy * dt;
  g.handIncome += (hand / dt - g.handIncome) * (1 - Math.exp(-dt / 8));
  for (const r in res.fx.made) if (res.fx.made[r as Res]! > 1e-9) register(g, r as Res);
  for (const r in res.fx.voidOut) g.void[r as Res] = Math.max(0, (g.void[r as Res] ?? 0) - res.fx.voidOut[r as Res]! * dt);
  let room = Math.max(0, g.stats.void_capacity - voidTotal(g));
  for (const r in res.fx.voidIn) {
    const x = Math.min(room, res.fx.voidIn[r as Res]! * dt);
    if (x > 0) { g.void[r as Res] = (g.void[r as Res] ?? 0) + x; room -= x; }
  }
  for (const [cell, use] of res.bufUse) {
    const b = g.rt[cell]!.buf;
    for (const k in use) { b[k] = Math.max(0, b[k] - use[k] * dt); if (b[k] < 1e-9) delete b[k]; }
  }
  g.main.cells.forEach((d, i) => {
    if (!d) return;
    const rt = g.rt[i]!, fx = res.cellFx[i]!;
    for (const r in fx.stored) {
      const v = (rt.store[r as Res] ?? 0) + fx.stored[r as Res]! * dt;
      if (v > 1e-9) rt.store[r as Res] = v; else delete rt.store[r as Res];
    }
    if (fx.star > 0) rt.star += fx.star * dt;
    if (d.kind === 'manual_assembler') {
      for (const x of res.cells[i]!.ins) rt.part[x.res] = Math.min(1, (rt.part[x.res] ?? 0) + x.rate * dt);
      // 다 모인 것은 흐름이 멎어 있어도 자리가 나면 들어간다
      for (const r of Object.keys(rt.part) as Res[]) if (rt.part[r]! >= 1 - 1e-9 && acceptsItem(g, i, r)) { delete rt.part[r]; giveItem(g, i, r); }
    }
    // 끝까지 부어도 반올림 오차로 딱 닿지 않을 수 있다
    if (g.endedAt === null && rt.star >= STAR_GOAL * (1 - 1e-12)) { g.endedAt = g.time; g.events.push({ type: 'ending' }); }
  });
}

export const income = (g: Game) => g.last.fx.energy + g.handIncome;
/** 초당 생산량 (원소 화면 · 상단 바) */
export const madeRate = (g: Game, r: Res) => g.last.fx.made[r] ?? 0;
/** 가장 많이 찬 항성 조립기 */
export function bestStar(g: Game): { cell: number; amount: number; rate: number } | null {
  let best: { cell: number; amount: number; rate: number } | null = null;
  g.main.cells.forEach((d, i) => {
    if (d && hasStar(d) && (!best || g.rt[i]!.star > best.amount)) best = { cell: i, amount: g.rt[i]!.star, rate: g.last.cellFx[i]?.star ?? 0 };
  });
  return best;
}

// ── 해금 트리 ──────────────────────────────────────
const QUARKS: Res[] = ['up_quark', 'down_quark'];
/** 떠다니는 것 + 장치에 쌓인 것 + 공허주머니와 보관함 */
export const quarkCount = (g: Game) =>
  g.loose.filter((l) => QUARKS.includes(l.res)).length + g.rt.reduce((s, x) => s + (x?.queue.filter((r) => QUARKS.includes(r)).length ?? 0), 0)
  + QUARKS.reduce((s, r) => s + owned(g, r), 0);
export const have = (g: Game, r: CostRes) => (r === 'energy' ? g.energy : r === 'any_quark' ? quarkCount(g) : owned(g, r));
/** 공허주머니, 보관함 순서로 뺀다. 모자란 양을 돌려준다 */
function payStored(g: Game, r: Res, amount: number): number {
  let left = amount;
  for (const s of [g.void, ...g.rt.filter((x) => x).map((x) => x!.store)]) {
    const x = Math.min(left, s[r] ?? 0);
    if (x > 0) { s[r] = s[r]! - x; left -= x; if (s[r]! <= 0) delete s[r]; }
  }
  return left;
}
/** 많이 쌓인 장치부터 낱개를 쓰고, 떠다니는 것, 보관함 순서로 쓴다 */
function payQuarks(g: Game, amount: number) {
  let left = amount;
  while (left >= 1) {
    let best: Res[] | null = null, n = 0;
    for (const x of g.rt) { const c = x?.queue.filter((r) => QUARKS.includes(r)).length ?? 0; if (c > n) { n = c; best = x!.queue; } }
    if (!best) break;
    best.splice(best.findIndex((r) => QUARKS.includes(r)), 1);
    left--;
  }
  g.loose = g.loose.filter((l) => !(left >= 1 && QUARKS.includes(l.res) && left--));
  for (const r of QUARKS) if (left > 0) left = payStored(g, r, left);
}
const enough = (a: number, b: number) => a >= b * (1 - 1e-12);

export type NodeState = 'locked' | 'poor' | 'ready' | 'done';
export function nodeState(g: Game, id: string): NodeState {
  const n = NODE[id], cost = nextCost(g.levels, n);
  if (!cost) return 'done';
  if (!requirementsMet(g.levels, n)) return 'locked';
  return cost.every((c) => enough(have(g, c.res), c.amount)) ? 'ready' : 'poor';
}
export function buyNode(g: Game, id: string): boolean {
  if (nodeState(g, id) !== 'ready') return false;
  for (const c of nextCost(g.levels, NODE[id])!) {
    if (c.res === 'energy') g.energy = Math.max(0, g.energy - c.amount);
    else if (c.res === 'any_quark') payQuarks(g, c.amount);
    else payStored(g, c.res, c.amount);
  }
  g.levels = { ...g.levels, [id]: levelOf(g.levels, id) + 1 };
  if (g.pinned === id && nextCost(g.levels, NODE[id]) === null) g.pinned = null;
  applyLevels(g);
  g.events.push({ type: 'unlock', node: id });
  return true;
}
export function applyLevels(g: Game) {
  g.stats = computeStats(g.levels);
  const size = g.stats.warp_interior_size;
  const grow = (d: Device): Device => (d.design && d.design.size < size ? { ...d, design: expandDesign(d.design, size) } : d);
  if (g.main.cells.some((c) => c?.design && c.design.size < size)) g.main = { ...g.main, cells: g.main.cells.map((c) => c && grow(c)) };
  for (const b of g.blueprints) b.design = expandDesign(b.design, size);
  refresh(g);
}
/** 고정한 노드, 없으면 아직 안 산 것 중 에너지가 가장 싼 것 (UI U3.1) */
export function nextGoal(g: Game): string | null {
  if (g.pinned) return g.pinned;
  let best: string | null = null, low = Infinity;
  for (const n of NODES) {
    const c = nextCost(g.levels, n);
    if (!c || !requirementsMet(g.levels, n)) continue;
    const e = c.find((x) => x.res === 'energy')?.amount ?? 0;
    if (e < low) { low = e; best = n.id; }
  }
  return best;
}
export const tierOf = (g: Game) => maxTier(g.levels);

/** 보관함을 비운다. 다 쓸 수 없는 재료 때문에 철거하지 못하는 일을 막는다 */
export const emptyStore = (g: Game, cell: number) => { const rt = g.rt[cell]; if (rt) rt.store = {}; };
export const discardVoid = (g: Game, r: Res) => { delete g.void[r]; };
export const storeBlocked = (g: Game, cell: number) => {
  const d = g.main.cells[cell];
  return !!d && hasStorage(d) && Object.values(g.rt[cell]!.store).some((x) => x > 0);
};
export const analysisOf = (g: Game, d: Design) => analyze(d, envOf(g));
