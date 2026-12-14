import {
  ASSEMBLER_STOCK, BASIC_STORAGE_CAP, CLICK_INTERVAL, START_SIZE, stageSize, energyOf, WAVES, MANUAL_TIME, RECIPES, RECIPE_IDS, STAR_GOAL, GEN_RES, isManual, isManualGen, isQuark,
  type Amounts, type CostRes, type Kind, type Res, type Stats,
} from './data';
import { addAmounts, analyze, evaluate, type Env, type GridResult } from './analysis';
import { emptyGrid, hasStar, hasStorage, intern, midIndex, type Design, type Device, type Grid } from './design';
import { NODE, computeStats, levelOf, nextCost, recipeUnlocked, requirementsMet, stageOf, NODES, type Levels } from './tree';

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
  /** 수동 조립기에서 조립 칸이 비기를 기다리는 재료 */
  stock: Res[];
  /** 여러 종류를 내는 장치가 이어진 입력이 맡은 종류. 처음 들어온 것으로 정해지고 선을 끊으면 풀린다 */
  lock: Record<number, Res>;
  /** 자동 흐름에서 수동 조립기로 들어오는 중인, 아직 한 개가 안 된 양 */
  part: Amounts;
  /** 자동 장치가 낱개로 받아 둔 재료 */
  buf: Record<string, number>;
  /** 보관함 내용물. 구역은 안에 든 보관함 전체의 합 (ROADMAP A5) */
  store: Amounts;
  /** 항성 조립기에 든 수소 */
  star: number;
  wait: number;
  turn: number;
  /** 자동 장치 클릭 가속이 남은 초. 그동안 생산량이 배율만큼 늘어난다 */
  surge: number;
}
export interface Flight { from: number; to: number; port: number; res: Res; t: number }
/** 판 위를 떠다니는 쿼크. held 면 손에 잡혀 있다 */
export interface Loose { res: Res; x: number; y: number; vx: number; vy: number; age: number; held?: boolean }

export type GameEvent =
  | { type: 'unlock'; node: string }
  | { type: 'register'; res: Res }
  | { type: 'made'; cell: number; res: Res; energy: number }
  | { type: 'boost'; cell: number; amount: number }
  | { type: 'surge'; cell: number; seconds: number; mult: number }
  | { type: 'voidFull' }
  | { type: 'expand'; stage: number }
  | { type: 'ending' };

export interface Game {
  energy: number;
  levels: Levels;
  main: Grid;
  rt: (Runtime | null)[];
  flights: Flight[];
  loose: Loose[];
  /** 지금까지 나타난 쿼크 묶음 수 (WAVES) */
  wave: number;
  void: Amounts;
  /** 판 단계 = 지금까지 한 공간 확장 수 (PRD 6.1). 0 이면 시작 판 5 × 5 */
  stage: number;
  /** 한 번 겪은 일. 확장 직후 안내를 한 번만 띄운다 */
  seen: string[];
  registered: Res[];
  /** 한 번이라도 판에 놓아 본 장치 종류. 초반 안내가 철거 뒤에 다시 놓으라고 하지 않게 */
  built: string[];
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
  free, queue: [], making: -1, orders: 0, crafting: null, slots: [], stock: [], lock: {}, part: {}, buf: {}, store: {}, star: 0, wait: 0, turn: 0, surge: 0,
});

/** 시작 조립기 자리 (5 × 5 판 가운데) */
export const START_CELL = 12;

export function newGame(): Game {
  const main = emptyGrid(START_SIZE), cells = main.cells.slice();
  cells[START_CELL] = { kind: 'manual_assembler', rot: 0 };
  const g = makeGame({ main: { ...main, cells }, rt: cells.map((c) => (c ? newRuntime(true) : null)), wave: 0 });
  nextWave(g);
  return g;
}
/** 다음 쿼크 묶음을 판 가운데 둘레에 흩어 놓는다 */
export function nextWave(g: Game) {
  const w = WAVES[g.wave++];
  // 번갈아 놓아 두 색이 섞이게 한다
  const list: Res[] = [];
  for (let i = 0; i < Math.max(w.up_quark, w.down_quark); i++) { if (i < w.up_quark) list.push('up_quark'); if (i < w.down_quark) list.push('down_quark'); }
  // 판 크기에 맞춰 가운데 둘레에 흩는다 (10 × 10 기준 거리 2.2 · 3.4)
  const n = g.main.size, k = n / 10, c = n / 2;
  g.loose = list.map((res, i): Loose => {
    const a = (i / list.length) * Math.PI * 2 + g.wave, d = (list.length > 3 && i % 2 ? 3.4 : 2.2) * k, v = a * 3 + 1;
    return { res, x: c + 0.5 * k + Math.cos(a) * d, y: c - 0.5 * k + Math.sin(a) * d, vx: Math.cos(v) * 0.3 * k, vy: Math.sin(v) * 0.3 * k, age: 0 };
  });
}
export function makeGame(p: Partial<Game>): Game {
  const stage = p.stage ?? stageOf(p.levels ?? {});
  const main = p.main ?? emptyGrid(stageSize(stage));
  const g: Game = {
    energy: 0, levels: {}, main, rt: main.cells.map((c) => (c ? newRuntime() : null)), flights: [], loose: [], wave: WAVES.length, void: {},
    seen: [], registered: [], pinned: null, time: 0, endedAt: null,
    voidFull: false, last: null as unknown as GridResult, handIncome: 0, clickWait: 0, events: [], ...p,
    built: [...new Set([...(p.built ?? []), ...main.cells.flatMap((c) => (c ? [c.kind] : []))])],
    stage,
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

/** 기다리던 재료를 온 순서대로 조립 칸에 올린다 */
function loadSlots(g: Game, rt: Runtime) {
  if (!rt.stock.length) return;
  rt.stock = rt.stock.filter((r) => { if (!slotsUsable(g, [...rt.slots, r])) return true; rt.slots.push(r); return false; });
  if (slotRecipe(g, rt.slots)) return;
  // 칸에 든 것으로는 완성이 안 돼도, 기다리는 것까지 합쳐 되는 조합이 있으면 바꿔 올린다
  const pool = [...rt.slots, ...rt.stock], c = countOf(pool);
  const r = HAND_RECIPES.find((x) => recipeUnlocked(g.levels, x) && Object.entries(RECIPES[x]!).every(([k, n]) => (c[k as Res] ?? 0) >= n));
  if (!r) return;
  rt.slots = Object.entries(RECIPES[r]!).flatMap(([k, n]) => Array<Res>(n).fill(k as Res));
  for (const x of rt.slots) pool.splice(pool.indexOf(x), 1);
  rt.stock = pool;
}
/** 수동 장치에 걸린 생산 대기. 생성기는 예약 수(만드는 중 포함), 조립기는 만드는 중 + 지금 재료로 더 만들 수 있는 수 */
/** 수동 생성기 · 핵자 조립기의 생산 대기. progress 는 만드는 중인 것의 진행(0~1, 쉬면 -1), wait 는 그 뒤에 기다리는 수 */
export function pending(g: Game, cell: number): { progress: number; wait: number; full: boolean; res: Res | null } | null {
  const d = g.main.cells[cell], rt = g.rt[cell];
  if (!d || !rt) return null;
  const progress = rt.making >= 0 ? Math.min(1, rt.making / makeTime(g, d.kind)) : -1;
  if (isManualGen(d.kind)) {
    return { progress, wait: Math.max(0, rt.orders - (progress >= 0 ? 1 : 0)), full: rt.orders >= g.stats.make_queue, res: GEN_RES[d.kind] ?? null };
  }
  if (d.kind !== 'manual_assembler') return null;
  const c = countOf([...rt.slots, ...rt.stock]);
  let wait = 0;
  for (;;) {
    const r = HAND_RECIPES.find((x) => recipeUnlocked(g.levels, x) && Object.entries(RECIPES[x]!).every(([k, m]) => (c[k as Res] ?? 0) >= m));
    if (!r) break;
    for (const [k, m] of Object.entries(RECIPES[r]!)) c[k as Res]! -= m;
    wait++;
  }
  return { progress, wait, full: false, res: rt.crafting };
}
export const emptySlots = (g: Game, cell: number) => { const rt = g.rt[cell]; if (rt) { rt.slots = []; rt.stock = []; } };

/** 입력 하나에 한 종류만 받는 장치. 그 밖은 종류를 가리지 않거나(기초 보관함 · 공허주머니) 스스로 거른다 */
const oneKind = (d: Device | null) => d?.kind === 'manual_assembler' || d?.kind === 'assembler';
/** 이 입력을 차지한 종류 */
export const portKind = (g: Game, to: number, port: number): Res | null =>
  g.last.links.find((l) => l.to === to && l.port === port && !l.bad && l.res)?.res ?? g.rt[to]?.lock[port] ?? null;

/** 낱개 하나를 받을 수 있는가. 날아오는 중인 것도 자리를 차지한다 */
export function acceptsItem(g: Game, cell: number, res: Res): boolean {
  const d = g.main.cells[cell], rt = g.rt[cell];
  if (!d || !rt) return false;
  const coming = g.flights.filter((f) => f.to === cell);
  switch (d.kind) {
    case 'manual_assembler':
      return slotsUsable(g, [...rt.slots, ...rt.stock, ...coming.map((f) => f.res), res])
        || (slotsUsable(g, [res]) && [...rt.stock, ...coming.map((f) => f.res)].filter((r) => r === res).length < ASSEMBLER_STOCK);
    case 'assembler': {
      const need = d.recipe && RECIPES[d.recipe]![res];
      return !!need && (rt.buf[res] ?? 0) + coming.filter((f) => f.res === res).length + 1 <= need * 2;
    }
    case 'void_in': return voidTotal(g) + g.flights.length + 1 <= g.stats.void_capacity;
    case 'storage': return true;
    case 'manual_storage': return storeTotal(rt) + coming.length + 1 <= BASIC_STORAGE_CAP;
    case 'star': return res === 'hydrogen';
    default: return false;
  }
}
export function giveItem(g: Game, cell: number, res: Res) {
  const d = g.main.cells[cell]!, rt = g.rt[cell]!;
  const inc = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
  if (d.kind === 'manual_assembler') { rt.stock.push(res); loadSlots(g, rt); }
  else if (d.kind === 'assembler') inc(rt.buf, res);
  else if (d.kind === 'void_in') addAmounts(g.void, { [res]: 1 }, 1);
  else if (d.kind === 'storage' || d.kind === 'manual_storage') addAmounts(rt.store, { [res]: 1 }, 1);
  else if (d.kind === 'star') rt.star += 1;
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
  const rt = g.rt[cell], d = g.main.cells[cell];
  if (!rt || !d || g.clickWait > 1e-9) return false;
  if (!isManual(d.kind)) return surge(g, cell);
  if (rt.making < 0 || g.stats.click_boost <= 0) return false;
  rt.making += g.stats.click_boost;
  g.clickWait = CLICK_INTERVAL;
  g.events.push({ type: 'boost', cell, amount: g.stats.click_boost });
  return true;
}
/** 클릭 가속을 받는 자동 장치 */
export const SURGE_KINDS = new Set<Kind>(['gen_up', 'gen_down', 'gen_electron', 'assembler', 'void_out']);
/** 자동 장치 클릭 가속: 누른 장치의 생산량이 몇 초 동안 배율만큼 는다. 다시 누르면 남은 시간이 처음으로 돌아간다 */
function surge(g: Game, cell: number, auto = false): boolean {
  const d = g.main.cells[cell]!, rt = g.rt[cell]!, k = g.stats.auto_click;
  if (k <= 0 || !SURGE_KINDS.has(d.kind)) return false;
  // 자동화로 이어 누를 때는 가속이 새로 걸릴 때만 알린다
  if (!auto || rt.surge <= 0) g.events.push({ type: 'surge', cell, seconds: k, mult: g.stats.auto_click_mult });
  rt.surge = k;
  g.clickWait = CLICK_INTERVAL;
  return true;
}
/** 클릭 자동화: 마우스를 올려 둔 칸을 누른 것처럼 한다. 0.1초 간격 제한이 그대로라 초당 10번이다.
 *  수동 생성기는 만들고 클릭 강화가 걸리며(클릭 강화 자동화), 자동 장치는 클릭 가속이 이어진다(자동 장치 클릭 가속 자동화) */
export function autoTap(g: Game, cell: number): boolean {
  const d = g.main.cells[cell], rt = g.rt[cell];
  if (!d || !rt || g.clickWait > 1e-9) return false;
  if (!isManual(d.kind)) return g.stats.auto_click_auto > 0 && surge(g, cell, true);
  if (g.stats.click_boost_auto <= 0) return false;
  // 손으로 누를 때와 같은 차례: 강화 먼저, 그다음 만들기
  const sped = rt.making >= 0 && g.stats.click_boost > 0;
  if (sped) rt.making += g.stats.click_boost;
  const made = isManualGen(d.kind) && startMaking(g, cell);
  // 아무 일도 없었어도 다음 시도는 0.1초 뒤
  g.clickWait = CLICK_INTERVAL;
  return made || sped;
}
/** 가속 중인 칸의 생산 배율 */
export const surgeOf = (g: Game, cell: number) => ((g.rt[cell]?.surge ?? 0) > 0 ? g.stats.auto_click_mult : 1);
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
  // 앞 묶음을 모두 조립하면 다음 묶음이 나타난다
  if (g.wave < WAVES.length && !g.loose.length && g.rt.every((x) => !x || (x.making < 0 && !x.slots.length && !x.stock.length))) nextWave(g);
  const n = g.main.size, r = 0.18;
  const solid = (x: number, y: number) => x < r || y < r || x > n - r || y > n - r || !!g.main.cells[Math.floor(y) * n + Math.floor(x)];
  for (const l of g.loose) {
    l.age += dt;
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

/** 수동 장치가 하나를 만드는 데 걸리는 초. 수동 쿼크 생성 속도는 업 · 다운쿼크 생성기에만 걸린다 */
export const makeTime = (g: Game, k: Kind) => MANUAL_TIME * (isQuark(GEN_RES[k]) ? g.stats.manual_quark_time : 1);

function tickManual(g: Game, dt: number): number {
  let earned = 0;
  const interval = 1 / g.stats.carry_rate, cap = g.stats.output_queue;
  g.main.cells.forEach((d, i) => {
    if (!d || !isManual(d.kind)) return;
    const rt = g.rt[i]!;
    if (d.kind === 'manual_assembler') loadSlots(g, rt);
    if (rt.making < 0 && rt.queue.length < cap) {
      const ready = d.kind === 'manual_assembler' ? slotRecipe(g, rt.slots) : null;
      if (ready) { rt.crafting = ready; rt.slots = []; rt.making = 0; } else if (rt.orders > 0) rt.making = 0;
    }
    if (rt.making >= 0) {
      rt.making += dt;
      if (rt.making >= makeTime(g, d.kind) - 1e-9) {
        rt.making = -1;
        const res = GEN_RES[d.kind] ?? rt.crafting;
        rt.orders = Math.max(0, rt.orders - 1);
        rt.crafting = null;
        if (res) {
          rt.queue.push(res);
          const e = energyOf(g.stats, res);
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
    const out = g.last.links.filter((l) => l.from === i && !l.bad);
    for (let k = 0; k < out.length; k++) {
      const l = out[(rt.turn + k) % out.length];
      const one = oneKind(g.main.cells[l.to]), kind = one ? portKind(g, l.to, l.port) : null;
      const can = items.filter((r) => (!kind || r === kind) && acceptsItem(g, l.to, r));
      // 아직 정해지지 않은 입력은 다른 입력이 맡지 않은 종류부터 맡는다
      const res = (one && !kind && can.find((r) => ![0, 1, 2].some((p) => portKind(g, l.to, p) === r))) || can[0];
      if (!res) continue;
      if (one && !kind) g.rt[l.to]!.lock[l.port] = res;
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
    giveItem(g, f.to, f.res);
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
    surge: (c) => surgeOf(g, c),
    manualWants: (c) => {
      const rt = g.rt[c]!, w: Amounts = {};
      for (const r of new Set(HAND_RECIPES.flatMap((x) => Object.keys(RECIPES[x]!) as Res[]))) {
        if (acceptsItem(g, c, r)) w[r] = Math.max(0, 1 - (rt.part[r] ?? 0)) / dt;
      }
      return w;
    },
  });
  // 여러 종류를 내는 장치의 선도 맡은 종류가 정해지면 그 색을 띤다. 이어진 선이 없어진 입력은 풀린다
  g.main.cells.forEach((d, i) => {
    const lock = g.rt[i]?.lock;
    if (!oneKind(d) || !lock) return;
    for (const p of [0, 1, 2]) {
      const ls = g.last.links.filter((l) => l.to === i && l.port === p), open = ls.filter((l) => !l.res);
      if (!open.length) delete lock[p];
      else { const kind = portKind(g, i, p); for (const l of open) l.res = kind; }
    }
  });
}

export function tick(g: Game, dt: number) {
  g.time += dt;
  g.clickWait = Math.max(0, g.clickWait - dt);
  for (const rt of g.rt) if (rt && rt.surge > 0) rt.surge = Math.max(0, rt.surge - dt);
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
const NUCLEONS: Res[] = ['proton', 'neutron'];
const nucleonsIn = (x: Runtime | null) => x?.queue.filter((r) => NUCLEONS.includes(r)).length ?? 0;
/** 장치에 쌓인 것 + 공허주머니와 보관함 */
export const nucleonCount = (g: Game) => g.rt.reduce((s, x) => s + nucleonsIn(x), 0) + NUCLEONS.reduce((s, r) => s + Math.floor(owned(g, r) + 1e-9), 0);
export const have = (g: Game, r: CostRes) => (r === 'energy' ? g.energy : r === 'any_nucleon' ? nucleonCount(g) : owned(g, r));
/** 공허주머니, 보관함 순서로 뺀다. 모자란 양을 돌려준다 */
function payStored(g: Game, r: Res, amount: number): number {
  let left = amount;
  for (const s of [g.void, ...g.rt.filter((x) => x).map((x) => x!.store)]) {
    const x = Math.min(left, s[r] ?? 0);
    if (x > 0) { s[r] = s[r]! - x; left -= x; if (s[r]! <= 0) delete s[r]; }
  }
  return left;
}
/** 많이 쌓인 장치부터 낱개를 쓰고, 모자라면 보관함에서 뺀다 */
function payNucleons(g: Game, amount: number) {
  let left = amount;
  while (left >= 1) {
    const best = g.rt.reduce((a, x) => (nucleonsIn(x) > nucleonsIn(a) ? x : a), null);
    if (!best) break;
    best.queue.splice(best.queue.findIndex((r) => NUCLEONS.includes(r)), 1);
    left--;
  }
  for (const r of NUCLEONS) if (left > 0) left = payStored(g, r, left);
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
    else if (c.res === 'any_nucleon') payNucleons(g, c.amount);
    else payStored(g, c.res, c.amount);
  }
  g.levels = { ...g.levels, [id]: levelOf(g.levels, id) + 1 };
  if (g.pinned === id && nextCost(g.levels, NODE[id]) === null) g.pinned = null;
  applyLevels(g);
  // 이제 쿼크는 생성기가 만든다
  if (id === 'manual_quark_generator') { g.loose = []; g.wave = WAVES.length; }
  g.events.push({ type: 'unlock', node: id });
  return true;
}
export function applyLevels(g: Game) {
  g.stats = computeStats(g.levels);
  while (g.stage < stageOf(g.levels)) expand(g);
  refresh(g);
}
/** 공간 확장 한 번 (PRD 6.3). 지금까지의 판 전체가 새 판의 가운데 칸이 된다. 짝수면 조금 왼쪽 위.
 *  1 은 5 × 5 를 10 × 10 의 가운데에 그대로 펼친다. 2 부터는 판이 구역(벽 · 포트가 있는 설계)이 된다 */
export function expand(g: Game) {
  const s = g.stage + 1, old = g.main, n = stageSize(s);
  if (s === 1) {
    const off = Math.floor((n - old.size) / 2), at = (i: number) => (i < 0 ? i : (Math.floor(i / old.size) + off) * n + (i % old.size) + off);
    const cells: (Device | null)[] = Array(n * n).fill(null), rt: (Runtime | null)[] = Array(n * n).fill(null);
    old.cells.forEach((c, i) => { cells[at(i)] = c; rt[at(i)] = g.rt[i]; });
    g.main = { size: n, cells, wires: old.wires.map((w) => ({ ...w, from: at(w.from), to: at(w.to) })) };
    g.rt = rt;
    g.flights = g.flights.map((f) => ({ ...f, from: at(f.from), to: at(f.to) }));
    for (const l of g.loose) { l.x += off; l.y += off; }
  } else {
    // 수동 장치의 낱개는 구역이 되면 돌지 않는다 (ROADMAP 결정 10). 보관함에 든 것은 구역 한 칸의 합으로 남는다
    const design = intern({ tier: s - 1, size: old.size, cells: old.cells, wires: old.wires, supply: [null, null, null] });
    const m = midIndex(n), center = m * n + m;
    const cells: (Device | null)[] = Array(n * n).fill(null), rt: (Runtime | null)[] = Array(n * n).fill(null);
    cells[center] = { kind: 'zone', rot: 0, design };
    const r = newRuntime();
    for (const x of g.rt) if (x) { addAmounts(r.store, x.store, 1); r.star += x.star; }
    rt[center] = r;
    g.main = { size: n, cells, wires: [] };
    g.rt = rt;
    g.flights = [];
    g.loose = [];
  }
  g.stage = s;
  g.events.push({ type: 'expand', stage: s });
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

/** 보관함을 비운다. 다 쓸 수 없는 재료 때문에 철거하지 못하는 일을 막는다 */
export const emptyStore = (g: Game, cell: number) => { const rt = g.rt[cell]; if (rt) rt.store = {}; };
export const discardVoid = (g: Game, r: Res) => { delete g.void[r]; };
export const storeBlocked = (g: Game, cell: number) => {
  const d = g.main.cells[cell];
  return !!d && hasStorage(d) && Object.values(g.rt[cell]!.store).some((x) => x > 0);
};
export const analysisOf = (g: Game, d: Design) => analyze(d, envOf(g));
