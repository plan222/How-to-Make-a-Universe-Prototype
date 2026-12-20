import {
  ASSEMBLER_STOCK, BASIC_STORAGE_CAP, CELL_TIME, CLICK_INTERVAL, START_DIM, stageDim, energyOf, WAVES, MANUAL_TIME, RECIPES, RECIPE_IDS, GEN_RES, PRICE_STEP, isManual, isManualGen, isQuark,
  type Amounts, type CostRes, type Kind, type Res, type Stats,
} from './data';
import { addAmounts, analyze, evaluate, type Env, type GridResult, type Override } from './analysis';
import { boardH, boardW, cellAt, center, COL_STEP, cubeDist, dimCount, dimH, dimW, inBoard, toCube, type Dim } from './hex';
import { anchorOf, coverOf, dimFields, dimOf, emptyGrid, midCell, wireLength, hasCel, hasStorage, intern, isStore, outPick, type Design, type Device, type Grid, type Link } from './design';
import { CEL_COUNT, SUN, celNeed, celWants } from './celestial';
import { BIG } from './solver';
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
  wait: number;
  /** 낱개를 나눠 보낼 차례. 자원마다 따로 돈다 (PRD 5.4 분배) */
  turn: number;
  turns?: Partial<Record<Res, number>>;
  /** 자동 장치 클릭 가속이 남은 초. 그동안 생산량이 배율만큼 늘어난다 */
  surge: number;
}
/** 관을 타고 가는 낱개. t 는 0 → 1, cells 는 지나는 관 칸 수 (칸마다 시간이 든다) */
/** 선을 타고 가는 낱개. jam 이면 받는 쪽이 꽉 차서 자리를 잡지 못한 채 왔다 — 입구 앞에 줄을 서서 기다린다 */
export interface Flight { from: number; to: number; port: number; res: Res; t: number; cells?: number; out?: number; jam?: boolean }
/** 한 선 위에서 입구 앞에 줄 설 수 있는 낱개 수. 넘으면 전처럼 내보낸 장치에서 기다린다 */
export const JAM_MAX = 3;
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
  /** k 번째 천체를 완성했다 */
  | { type: 'celestial'; k: number }
  | { type: 'ending' };

/** 지나가는 천체 하나 (PRD 11.8). x · y 는 화면 비율, 그림은 화면이 맡는다 */
export interface SkyObj { id: number; kind: 'star' | 'comet'; age: number; life: number; x: number; y: number }
export interface Sky {
  /** 무작위 상태. 코어는 난수를 직접 부르지 않고 이 수로 다음 값을 만든다 */
  seed: number;
  /** 다음 별똥별 · 혜성까지 남은 초 */
  star: number; comet: number;
  /** 혜성 가속이 남은 초 */
  boost: number;
  /** 유성우로 남은 별똥별 수와 다음까지 남은 초 */
  shower: number; showerWait: number;
  objs: SkyObj[];
  next: number;
}
export const newSky = (seed = 1): Sky => ({ seed, star: 30, comet: 76, boost: 0, shower: 0, showerWait: 0, objs: [], next: 1 });
/** 천체 사슬의 진행: k 번째 천체를 만드는 중이고 재료가 got 만큼 들어왔다. k = CEL_COUNT 면 모두 만들었다 */
export interface CelState { k: number; got: Amounts }
/** 설계 서랍에 넣은 구역 설계 (PRD 11.7) */
export interface Drawer { name: string; design: Design }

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
  /** 판 단계 = 지금까지 한 공간 확장 수 (PRD 6.1). 0 이면 시작 판 8 × 6 (판 넓히기 뒤 12 × 9) */
  stage: number;
  /** 장치 가격 고정을 산 때 종류마다 판에 산 대수. 가격은 이 대수 너머로 오르지 않는다 (ROADMAP B114) */
  priceLock?: Partial<Record<Kind, number>>;
  /** 한 번 겪은 일. 확장 직후 안내를 한 번만 띄운다 */
  seen: string[];
  /** 구역 안 클릭 가속 (B121): 판에서부터 들어간 구역 칸들(path)의 격자 안 칸(cell)이 남은 초(t). 판 칸은 rt.surge 를 쓴다. 저장하지 않는다 */
  zoneSurge: ZoneSurge[];
  registered: Res[];
  /** 한 번이라도 판에 놓아 본 장치 종류. 초반 안내가 철거 뒤에 다시 놓으라고 하지 않게 */
  built: string[];
  pinned: string | null;
  time: number;
  endedAt: number | null;
  cel: CelState;
  /** 천체를 완성한 시각 (하늘에 걸린 순서) */
  celAt: number[];
  sky: Sky;
  drawer: Drawer[];
  // 아래는 저장하지 않는다
  stats: Stats;
  voidFull: boolean;
  last: GridResult;
  /** 손으로 만들어 버는 초당 에너지 (최근 평균) */
  handIncome: number;
  /** 천체 조립기에 낱개로 들어온 재료: 이번 틱에 들어온 수와 초당 평균 (에너지 수입과 같은 방식) */
  celIn: Amounts;
  celHand: Amounts;
  /** 평균이 얼마나 찼는가 (0 → 1). 처음에는 덜 찬 만큼 나눠 실제 속도에 맞춘다 — 0 에서 출발해 남은 시간이 부풀지 않게 */
  celW: number;
  /** 클릭 강화가 다시 발동할 때까지 남은 시간 */
  clickWait: number;
  events: GameEvent[];
}

export const newRuntime = (free = false): Runtime => ({
  free, queue: [], making: -1, orders: 0, crafting: null, slots: [], stock: [], lock: {}, part: {}, buf: {}, store: {}, wait: 0, turn: 0, surge: 0,
});

/** 시작 조립기 자리 (8 × 6 판 가운데, 짝수라 조금 왼쪽 위) */
export const START_CELL = midCell(START_DIM);

export function newGame(): Game {
  const main = emptyGrid(START_DIM), cells = main.cells.slice();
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
  // 판 크기에 맞춰 가운데 둘레에 흩는다 (세로 10 칸 기준 거리 2.2 · 3.4)
  const n = dimOf(g.main), k = Math.min(dimW(n), dimH(n)) / 8.5, c = center(n, START_CELL);
  g.loose = list.map((res, i): Loose => {
    const a = (i / list.length) * Math.PI * 2 + g.wave, d = (list.length > 3 && i % 2 ? 3.4 : 2.2) * k, v = a * 3 + 1;
    return { res, x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d, vx: Math.cos(v) * 0.3 * k, vy: Math.sin(v) * 0.3 * k, age: 0 };
  });
}
export function makeGame(p: Partial<Game>): Game {
  const stage = p.stage ?? stageOf(p.levels ?? {});
  const main = p.main ?? emptyGrid(stageDim(stage, levelOf(p.levels ?? {}, 'board_widen') > 0));
  const g: Game = {
    energy: 0, levels: {}, main, rt: main.cells.map((c) => (c ? newRuntime() : null)), flights: [], loose: [], wave: WAVES.length, void: {},
    seen: [], registered: [], pinned: null, time: 0, endedAt: null, cel: { k: 0, got: {} }, celAt: [], sky: newSky(), drawer: [],
    voidFull: false, last: null as unknown as GridResult, handIncome: 0, celIn: {}, celHand: {}, celW: 0, clickWait: 0, events: [], zoneSurge: [], ...p,
    built: [...new Set([...(p.built ?? []), ...main.cells.flatMap((c) => (c ? [c.kind] : []))])],
    stage,
    // 다른 게임을 펼쳐 넣어도 수치는 늘 레벨과 천체에서 나온다
    stats: statsOf(p.levels ?? {}, p.cel?.k ?? 0),
  };
  if (levelOf(g.levels, 'price_lock') > 0 && !g.priceLock) lockPrices(g);
  refresh(g);
  return g;
}
/** 판에 돈을 내고 놓은 그 종류의 장치 수 (무료로 놓은 것은 빼고) */
export const paidCount = (g: Game, kind: Kind) => g.main.cells.reduce((n, c, i) => n + (c?.kind === kind && !g.rt[i]?.free ? 1 : 0), 0);
/** 장치 가격 고정: 지금 대수에서 가격을 멈춘다 */
function lockPrices(g: Game) {
  g.priceLock = Object.fromEntries(Object.keys(PRICE_STEP).map((k) => [k, paidCount(g, k as Kind)]));
}
/** 혜성 가속 중이면 판 전체 생산이 클릭 가속 배율만큼 (PRD 11.8) */
export const cometMult = (g: Game) => (g.sky.boost > 0 ? g.stats.auto_click_mult : 1);
export function envOf(g: Game): Env {
  const k = cometMult(g);
  return { ...g.stats, quark_production: g.stats.quark_production * k, electron_production: g.stats.electron_production * k, voidFull: g.voidFull, celWants: celWants(g.cel.k, g.cel.got) };
}

// ── 천체 (PRD 11장) ─────────────────────────────────
const ELEMENT_ENERGY: Record<number, Res[]> = {
  4: ['helium', 'lithium', 'beryllium', 'boron', 'carbon'], 5: ['nitrogen', 'oxygen', 'neon'], 6: ['magnesium', 'silicon'],
  7: ['sulfur', 'argon'], 10: ['calcium', 'titanium', 'chromium', 'iron'],
};
/** 해금 트리의 수치 위에 천체 보상을 얹는다. done = 만든 천체 수 */
export function statsOf(lv: Levels, done: number): Stats {
  const s = computeStats(lv), at = (n: number) => done >= n;
  if (at(1)) s.manual_free += 1;
  // 첫 빛: 클릭 범위 +1. 클릭 범위 강화 노드와 둘 다 있어야 두 겹(19칸)이 된다 (B122)
  if (at(2)) s.click_range += 1;
  if (at(3)) s.assembly_ratio *= 2;
  if (at(4)) s.drawer = 1;
  if (at(5)) s.special_zone = 1;
  if (at(6)) s.starfall = 1;
  if (at(7)) s.assembly_ratio *= 2;
  // 벽에서 해방: 공허주머니에 상한이 없다
  if (at(8)) { s.void_free = 1; s.void_io_speed = BIG; s.void_capacity = 1e300; }
  if (at(9)) s.comet = 1;
  if (at(11)) s.auto_click *= 2;
  if (at(12)) s.meteor = 1;
  if (at(13)) s.comet_time = 20;
  if (at(14)) s.sun_recipe = 1;
  for (const [n, list] of Object.entries(ELEMENT_ENERGY)) if (at(Number(n))) for (const r of list) (s as Record<string, number>)[`energy_${r}`] += 4;
  return s;
}
/** 조합법을 걸 수 있는가. 태양 조합법은 첫 태양을 만들면 열린다 */
export const canRecipe = (g: Game, r: Res) => (r === 'sun' ? g.stats.sun_recipe > 0 : recipeUnlocked(g.levels, r));
/** 판 어딘가에 놓인 천체 조립기: 경로(구역 칸들)와 그 격자의 칸 */
export function findCel(g: Game): { path: number[]; cell: number } | null {
  const path: number[] = [];
  let cur: Grid = g.main;
  for (;;) {
    const i = cur.cells.findIndex((c) => hasCel(c));
    if (i < 0) return null;
    const c = cur.cells[i]!;
    if (c.kind === 'celestial') return { path, cell: i };
    path.push(i); cur = c.design!;
  }
}
/** 천체 조립기를 판에서 뺀다. 이어진 선도 끊긴다 */
function dropCel(g: Game) {
  const at = findCel(g);
  if (!at) return;
  const strip = (grid: Grid, depth: number): Grid => {
    const cells = grid.cells.slice();
    let wires = grid.wires;
    if (depth === at.path.length) { cells[at.cell] = null; wires = wires.filter((w) => w.from !== at.cell && w.to !== at.cell); }
    else { const k = at.path[depth], c = cells[k]!; cells[k] = { ...c, design: strip(c.design!, depth + 1) as Design }; }
    const next = { ...grid, cells, wires };
    return depth === 0 ? next : intern(next as Design);
  };
  g.main = strip(g.main, 0);
  if (!at.path.length) { g.rt[at.cell] = null; g.flights = g.flights.filter((f) => f.to !== at.cell); }
}
/** 재료가 다 찼으면 천체를 완성한다: 조립기가 판을 떠나고 보상이 붙고 다음 설계도가 열린다 */
function checkCel(g: Game) {
  if (g.cel.k >= CEL_COUNT || celWants(g.cel.k, g.cel.got).length) return;
  const k = g.cel.k;
  dropCel(g);
  g.cel = { k: k + 1, got: {} };
  g.celIn = {}; g.celHand = {}; g.celW = 0;
  g.celAt = [...g.celAt, g.time];
  g.stats = statsOf(g.levels, g.cel.k);
  g.events.push({ type: 'celestial', k });
  if (k === SUN && g.endedAt === null) { g.endedAt = g.time; g.events.push({ type: 'ending' }); }
  refresh(g);
}
/** 천체 조립기에 재료를 넣는다. 다 찬 재료는 넘치지 않는다 */
function feedCel(g: Game, add: Amounts, k = 1) {
  if (g.cel.k >= CEL_COUNT) return;
  const need = celNeed(g.cel.k);
  for (const r in add) {
    const n = need[r as Res];
    if (n === undefined) continue;
    g.cel.got[r as Res] = Math.min(n, (g.cel.got[r as Res] ?? 0) + add[r as Res]! * k);
  }
}

// ── 지나가는 천체 (PRD 11.8) ─────────────────────────
/** 0 ~ 1 무작위. 상태는 게임에 있어 저장 · 불러오기에도 같은 흐름이다 */
function rand(sky: Sky) { sky.seed = (Math.imul(sky.seed, 1664525) + 1013904223) >>> 0; return sky.seed / 4294967296; }
const STAR_LIFE = 6, COMET_LIFE = 8, SHOWER = 5, SHOWER_GAP = 0.4;
function spawn(sky: Sky, kind: SkyObj['kind']) {
  sky.objs.push({ id: sky.next++, kind, age: 0, life: kind === 'star' ? STAR_LIFE : COMET_LIFE, x: kind === 'star' ? 0.5 + rand(sky) * 0.42 : 0.72 + rand(sky) * 0.2, y: kind === 'star' ? 0.2 + rand(sky) * 0.62 : 0.12 + rand(sky) * 0.15 });
}
function tickSky(g: Game, dt: number) {
  const sky = g.sky, s = g.stats;
  sky.boost = Math.max(0, sky.boost - dt);
  for (const o of sky.objs) o.age += dt;
  sky.objs = sky.objs.filter((o) => o.age < o.life);
  if (s.starfall > 0 && (sky.star -= dt) <= 0) { spawn(sky, 'star'); sky.star = 20 + rand(sky) * 20; }
  // 76초는 끝까지 바뀌지 않는다. 지구를 만들었으면 혜성이 지나간 직후 유성우 (누르지 않아도 온다)
  if (s.comet > 0 && (sky.comet -= dt) <= 0) { spawn(sky, 'comet'); sky.comet += 76; if (s.meteor > 0) { sky.shower = SHOWER; sky.showerWait = COMET_LIFE; } }
  if (sky.shower > 0 && (sky.showerWait -= dt) <= 0) { spawn(sky, 'star'); sky.shower--; sky.showerWait = SHOWER_GAP; }
}
/** 지나가는 천체를 눌렀다. 별똥별은 판 전체 생산 10초치, 혜성은 판 전체 가속. 받은 것을 돌려준다 */
export function catchSky(g: Game, id: number): { kind: SkyObj['kind']; energy: number; made: Amounts; cel: boolean } | null {
  const o = g.sky.objs.find((x) => x.id === id);
  if (!o) return null;
  g.sky.objs = g.sky.objs.filter((x) => x !== o);
  if (o.kind === 'comet') { g.sky.boost = g.stats.comet_time; refresh(g); return { kind: 'comet', energy: 0, made: {}, cel: false }; }
  return { kind: 'star', ...windfall(g, 10) };
}
/** 판 전체 생산 sec 초치를 바로 받는다. 혜성 가속 중이어도 가속 전 생산량으로 센다 */
export function windfall(g: Game, sec: number): { energy: number; made: Amounts; cel: boolean } {
  const fx = g.last.fx, k = sec / cometMult(g), made: Amounts = {};
  g.energy += fx.energy * k;
  addAmounts(made, fx.made, k);
  g.main.cells.forEach((d, i) => {
    const c = d && g.last.cellFx[i];
    if (!c) return;
    const rt = g.rt[i]!;
    for (const r in c.stored) { const v = (rt.store[r as Res] ?? 0) + c.stored[r as Res]! * k; if (v > 1e-9) rt.store[r as Res] = v; else delete rt.store[r as Res]; }
  });
  let room = Math.max(0, g.stats.void_capacity - voidTotal(g));
  for (const r in fx.voidIn) { const x = Math.min(room, Math.max(0, (fx.voidIn[r as Res]! - (fx.voidOut[r as Res] ?? 0)) * k)); if (x > 0) { g.void[r as Res] = (g.void[r as Res] ?? 0) + x; room -= x; } }
  const cel = Object.values(fx.cel).some((x) => x > 0);
  feedCel(g, fx.cel, k);
  checkCel(g);
  return { energy: fx.energy * k, made, cel };
}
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
/** 핵자 조립기가 만들 수 있는 조합법. 팝업에서 하나를 골랐으면(pick) 그것만 (PRD 10.1) */
const handFor = (g: Game, pick?: Res) => HAND_RECIPES.filter((r) => recipeUnlocked(g.levels, r) && (!pick || r === pick));
export function slotRecipe(g: Game, slots: Res[], pick?: Res): Res | null {
  const c = countOf(slots);
  return handFor(g, pick).find((r) => Object.keys(c).length === Object.keys(RECIPES[r]!).length
    && Object.entries(RECIPES[r]!).every(([k, n]) => c[k as Res] === n)) ?? null;
}
/** 이 재료들을 담는 조합법이 하나라도 있는가. 엉뚱한 재료로 홈이 막히는 것을 막는다 */
const slotsUsable = (g: Game, slots: Res[], pick?: Res) => {
  const c = countOf(slots);
  return handFor(g, pick).some((r) => Object.entries(c).every(([k, n]) => (RECIPES[r]![k as Res] ?? 0) >= n));
};

/** 기다리던 재료를 온 순서대로 조립 칸에 올린다 */
function loadSlots(g: Game, rt: Runtime, pick?: Res) {
  if (!rt.stock.length) return;
  rt.stock = rt.stock.filter((r) => { if (!slotsUsable(g, [...rt.slots, r], pick)) return true; rt.slots.push(r); return false; });
  if (slotRecipe(g, rt.slots, pick)) return;
  // 칸에 든 것으로는 완성이 안 돼도, 기다리는 것까지 합쳐 되는 조합이 있으면 바꿔 올린다
  const pool = [...rt.slots, ...rt.stock], c = countOf(pool);
  const r = handFor(g, pick).find((x) => Object.entries(RECIPES[x]!).every(([k, n]) => (c[k as Res] ?? 0) >= n));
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
    const r = handFor(g, d.recipe).find((x) => Object.entries(RECIPES[x]!).every(([k, m]) => (c[k as Res] ?? 0) >= m));
    if (!r) break;
    for (const [k, m] of Object.entries(RECIPES[r]!)) c[k as Res]! -= m;
    wait++;
  }
  return { progress, wait, full: false, res: rt.crafting };
}
/** 핵자 조립기가 만들 것을 바꾼 뒤: 조립 칸의 재료를 대기로 되돌려 새 조합법으로 다시 올린다 */
export function repackSlots(g: Game, cell: number) {
  const d = g.main.cells[cell], rt = g.rt[cell];
  if (!d || !rt || d.kind !== 'manual_assembler') return;
  rt.stock = [...rt.slots, ...rt.stock]; rt.slots = [];
  loadSlots(g, rt, d.recipe);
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
  const coming = g.flights.filter((f) => f.to === cell && !f.jam);
  switch (d.kind) {
    case 'manual_assembler':
      // 만들 것을 골랐으면 그 조합법의 재료만, 두 번 조립할 만큼까지만 받는다. 남는 쿼크는 생성기에서 기다린다
      if (d.recipe) return [...rt.slots, ...rt.stock, ...coming.map((f) => f.res)].filter((r) => r === res).length < (RECIPES[d.recipe]![res] ?? 0) * 2;
      return slotsUsable(g, [...rt.slots, ...rt.stock, ...coming.map((f) => f.res), res])
        || (slotsUsable(g, [res]) && [...rt.stock, ...coming.map((f) => f.res)].filter((r) => r === res).length < ASSEMBLER_STOCK);
    case 'assembler': {
      const need = d.recipe && RECIPES[d.recipe]![res];
      return !!need && (rt.buf[res] ?? 0) + coming.filter((f) => f.res === res).length + 1 <= need * 2;
    }
    case 'void_in': return voidTotal(g) + g.flights.filter((f) => !f.jam).length + 1 <= g.stats.void_capacity;
    case 'storage': return true;
    case 'manual_storage': return storeTotal(rt) + coming.length + 1 <= BASIC_STORAGE_CAP;
    case 'celestial': {
      const n = g.cel.k < CEL_COUNT ? celNeed(g.cel.k)[res] : undefined;
      return n !== undefined && (g.cel.got[res] ?? 0) + coming.filter((f) => f.res === res).length + 1 <= n + 1e-9;
    }
    default: return false;
  }
}
/** 비어 있다면 받을 종류인가. 꽉 차서 지금은 못 받아도 선을 타고 가 입구에서 기다릴 수 있다 */
function wantsItem(g: Game, cell: number, res: Res): boolean {
  const d = g.main.cells[cell];
  if (!d || !g.rt[cell]) return false;
  switch (d.kind) {
    case 'manual_assembler': return d.recipe ? !!RECIPES[d.recipe]![res] : slotsUsable(g, [res]);
    case 'assembler': return !!(d.recipe && RECIPES[d.recipe]![res]);
    case 'celestial': return g.cel.k < CEL_COUNT && celNeed(g.cel.k)[res] !== undefined;
    case 'void_in': case 'storage': case 'manual_storage': return true;
    default: return false;
  }
}
export function giveItem(g: Game, cell: number, res: Res) {
  const d = g.main.cells[cell]!, rt = g.rt[cell]!;
  const inc = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
  if (d.kind === 'manual_assembler') { rt.stock.push(res); loadSlots(g, rt, d.recipe); }
  else if (d.kind === 'assembler') inc(rt.buf, res);
  else if (d.kind === 'void_in') addAmounts(g.void, { [res]: 1 }, 1);
  else if (d.kind === 'storage' || d.kind === 'manual_storage') addAmounts(rt.store, { [res]: 1 }, 1);
  else if (d.kind === 'celestial') { inc(g.celIn, res); feedCel(g, { [res]: 1 }); checkCel(g); }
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
/** 한 칸을 누른 효과 (간격 제한은 부르는 쪽이 본다): 수동 장치는 클릭 강화, 자동 장치는 클릭 가속 */
function boostOne(g: Game, cell: number): boolean {
  const rt = g.rt[cell], d = g.main.cells[cell];
  if (!rt || !d) return false;
  if (!isManual(d.kind)) return surge(g, cell);
  if (rt.making < 0 || g.stats.click_boost <= 0) return false;
  rt.making += g.stats.click_boost;
  g.events.push({ type: 'boost', cell, amount: g.stats.click_boost });
  return true;
}
/** 클릭 강화: 일하는 수동 장치를 누르면 그만큼 빨리 끝난다. 자동 장치는 클릭 가속 */
export function boost(g: Game, cell: number): boolean {
  if (g.clickWait > 1e-9 || !boostOne(g, cell)) return false;
  g.clickWait = CLICK_INTERVAL;
  return true;
}
/** 클릭 범위 강화: 누른 칸과 둘레 칸들(1칸 → 7칸 → 19칸)을 한 번에 누른다.
 *  칸마다 강화 · 가속이 걸리고(간격 제한은 한 번만 센다), 수동 생성기는 만들기까지 한다. 만들기를 시작한 칸들을 돌려준다 */
export function pressCells(g: Game, cells: readonly number[]): Set<number> {
  const made = new Set<number>(), wait = g.clickWait > 1e-9;
  let hit = false;
  for (const c of cells) {
    const d = g.main.cells[c];
    if (!d || !g.rt[c]) continue;
    // 손으로 누를 때의 차례: 강화 먼저, 그다음 만들기
    if (!wait && boostOne(g, c)) hit = true;
    if (isManualGen(d.kind) && startMaking(g, c)) made.add(c);
  }
  if (hit) g.clickWait = CLICK_INTERVAL;
  return made;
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
  return true;
}
/** 구역 안 클릭 가속 한 칸 (B121) */
export interface ZoneSurge { path: number[]; cell: number; t: number }
const samePath = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, k) => x === b[k]);
/** 경로(판에서부터 들어간 구역 칸들)가 가리키는 격자. 구역이 아니게 되었으면 null */
export function gridAtPath(g: Game, path: readonly number[]): Grid | null {
  let gr: Grid = g.main;
  for (const i of path) { const d = gr.cells[i]; if (d?.kind !== 'zone' || !d.design) return null; gr = d.design; }
  return gr;
}
/** 경로 안 칸의 클릭 가속 남은 초 (판이면 rt.surge) */
export function surgeLeft(g: Game, path: readonly number[], cell: number): number {
  if (!path.length) return g.rt[cell]?.surge ?? 0;
  return g.zoneSurge.find((e) => e.cell === cell && samePath(e.path, path))?.t ?? 0;
}
/** 경로 안 칸의 클릭 가속 배율 (혜성 가속 중이면 1 — 한 번만 곱한다) */
export const surgeMultAt = (g: Game, path: readonly number[], cell: number) => (surgeLeft(g, path, cell) > 0 && g.sky.boost <= 0 ? g.stats.auto_click_mult : 1);
/** 클릭 가속을 건다: 판 칸은 rt, 구역 안 칸은 zoneSurge. 자동화로 이어 누를 때는 새로 걸릴 때만 알린다 */
function setSurge(g: Game, path: readonly number[], cell: number, auto = false) {
  const k = g.stats.auto_click;
  if (!auto || surgeLeft(g, path, cell) <= 0) g.events.push({ type: 'surge', cell, seconds: k, mult: g.stats.auto_click_mult });
  if (!path.length) { g.rt[cell]!.surge = k; return; }
  const e = g.zoneSurge.find((x) => x.cell === cell && samePath(x.path, path));
  if (e) e.t = k; else g.zoneSurge.push({ path: [...path], cell, t: k });
}
/** 구역 안에서 누르기 (B121): 그 구역 한 벌의 범위 안 자동 장치에 클릭 가속. 같은 설계를 쓰는 다른 구역은 그대로 */
export function pressZone(g: Game, path: readonly number[], cells: readonly number[]): boolean {
  const gr = path.length ? gridAtPath(g, path) : null;
  if (!gr || g.clickWait > 1e-9 || g.stats.auto_click <= 0) return false;
  let hit = false;
  for (const c of cells) { const d = gr.cells[c]; if (d && SURGE_KINDS.has(d.kind)) { setSurge(g, path, c); hit = true; } }
  if (hit) { g.clickWait = CLICK_INTERVAL; refresh(g); }
  return hit;
}
/** 칸 전체 가속 (B121): 구역 칸을 3초 꾹 누르면 그 구역 전체(안의 모든 장치 · 에너지)가 배율만큼 */
export function surgeWhole(g: Game, path: readonly number[], cell: number): boolean {
  const gr = gridAtPath(g, path);
  if (!gr || g.stats.zone_surge <= 0 || g.stats.auto_click <= 0 || gr.cells[cell]?.kind !== 'zone') return false;
  setSurge(g, path, cell);
  refresh(g);
  return true;
}
/** 구역 안 가속을 분석에 넘길 모양. 혜성 가속 중이면 없다 */
export function surgeTree(g: Game, from: readonly number[] = []): Override | undefined {
  if (!g.zoneSurge.length || g.sky.boost > 0) return undefined;
  const root: Override = { surge: new Map(), inner: new Map() }, k = g.stats.auto_click_mult;
  let any = false;
  for (const e of g.zoneSurge) {
    if (e.path.length < from.length || !samePath(e.path.slice(0, from.length), from)) continue;
    let o = root;
    for (const i of e.path.slice(from.length)) { let n = o.inner.get(i); if (!n) o.inner.set(i, (n = { surge: new Map(), inner: new Map() })); o = n; }
    o.surge.set(e.cell, k); any = true;
  }
  return any ? root : undefined;
}
/** 구역 화면에 보일 분석: 그 구역 한 벌에 걸린 가속까지 */
export const analysisAt = (g: Game, path: readonly number[], d: Design) => analyze(d, envOf(g), 0, surgeTree(g, path));
/** 가속 중인 칸의 생산 배율 */
export const surgeOf = (g: Game, cell: number) => ((g.rt[cell]?.surge ?? 0) > 0 && g.sky.boost <= 0 ? g.stats.auto_click_mult : 1);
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
  const n = dimOf(g.main), at = cellAt(n, { x, y }), cell = at >= 0 ? anchorOf(g.main, at) : -1;
  if (cell >= 0 && g.main.cells[cell]) {
    if (!acceptsItem(g, cell, l.res)) return false;
    g.loose = g.loose.filter((o) => o !== l);
    giveItem(g, cell, l.res);
    return true;
  }
  l.x = Math.max(0.2, Math.min(boardW(n) - 0.2, x));
  l.y = Math.max(0.2, Math.min(boardH(n) - 0.2, y));
  return true;
}
function tickLoose(g: Game, dt: number) {
  // 앞 묶음을 모두 조립하면 다음 묶음이 나타난다
  if (g.wave < WAVES.length && !g.loose.length && g.rt.every((x) => !x || (x.making < 0 && !x.slots.length && !x.stock.length))) nextWave(g);
  const n = dimOf(g.main), r = 0.18, W = boardW(n), H = boardH(n);
  const cover = coverOf(g.main);
  const solid = (x: number, y: number) => { const i = cellAt(n, { x, y }); return x < r || y < r || x > W - r || y > H - r || i < 0 || !!g.main.cells[i] || cover.has(i); };
  for (const l of g.loose) {
    l.age += dt;
    if (l.held) continue;
    // 장치에 부딪히면 튕긴다. 이미 장치 밑에 있으면 그대로 빠져나오게 둔다
    const stuck = solid(l.x, l.y);
    const nx = l.x + l.vx * dt, ny = l.y + l.vy * dt;
    if (!stuck && solid(nx, l.y)) l.vx = -l.vx; else l.x = nx;
    if (!stuck && solid(l.x, ny)) l.vy = -l.vy; else l.y = ny;
    if (l.x < r) l.vx = Math.abs(l.vx); else if (l.x > W - r) l.vx = -Math.abs(l.vx);
    if (l.y < r) l.vy = Math.abs(l.vy); else if (l.y > H - r) l.vy = -Math.abs(l.vy);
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

const linkKey = (f: Pick<Flight, 'from' | 'to' | 'port' | 'out'>) => `${f.from},${f.to},${f.port},${f.out ?? 0}`;
const sameLink = (f: Flight, l: Pick<Flight, 'from' | 'to' | 'port' | 'out'>) => linkKey(f) === linkKey(l);
/** 줄 선 낱개 사이 간격 (선 한 칸 길이 기준) */
const JAM_GAP = 0.3;

/** 수동 장치가 하나를 만드는 데 걸리는 초. 수동 쿼크 생성 속도는 업 · 다운쿼크 생성기에만 걸린다 */
export const makeTime = (g: Game, k: Kind) => MANUAL_TIME * (isQuark(GEN_RES[k]) ? g.stats.manual_quark_time : 1);

function tickManual(g: Game, dt: number): number {
  let earned = 0;
  const interval = 1 / g.stats.carry_rate, cap = g.stats.output_queue;
  // 줄 선 낱개가 받을 종류가 아니게 되면 내보낸 장치로 돌아간다
  g.flights = g.flights.filter((f) => {
    if (!f.jam || wantsItem(g, f.to, f.res)) return true;
    g.rt[f.from]?.queue.push(f.res);
    return false;
  });
  g.main.cells.forEach((d, i) => {
    if (!d || !isManual(d.kind)) return;
    const rt = g.rt[i]!;
    if (d.kind === 'manual_assembler') loadSlots(g, rt, d.recipe);
    if (rt.making < 0 && rt.queue.length < cap) {
      const ready = d.kind === 'manual_assembler' ? slotRecipe(g, rt.slots, d.recipe) : null;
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
    // 자리가 나면 줄 선 것 가운데 먼저 온 것이 들어간다. 내보낸 장치의 차례에 하나씩 — 줄이 한꺼번에 밀려들어 다른 재료의 자리를 뺏지 않는다
    const front = g.flights.find((f) => f.jam && f.from === i && acceptsItem(g, f.to, f.res));
    if (front) { delete front.jam; rt.wait = interval; return; }
    const items = d.kind === 'manual_storage' ? (Object.keys(rt.store) as Res[]).filter((r) => rt.store[r]! >= 1 - 1e-9) : [...new Set(rt.queue)];
    if (!items.length) return;
    const out = g.last.links.filter((l) => l.from === i && !l.bad);
    /** 이 선으로 res 를 보낼 수 있는가. 기초 보관함은 출력 변마다 고른 자원만 내보낸다 (고르지 않았으면 받는 쪽이 필요한 것) */
    const fits = (l: (typeof out)[number], res: Res, jam: boolean) => {
      const one = oneKind(g.main.cells[l.to]), kind = outPick(d, l.out) ?? (one ? portKind(g, l.to, l.port) : null);
      // 꽉 찬 곳에도 줄 설 자리가 남았으면 보낸다 (받을 종류일 때만)
      const room = jam ? wantsItem(g, l.to, res) && g.flights.filter((f) => f.jam && sameLink(f, l)).length < JAM_MAX : acceptsItem(g, l.to, res);
      if (kind ? res !== kind : !room) return false;
      if (kind && !room) return false;
      // 아직 정해지지 않은 입력은 다른 입력이 맡은 종류를 받지 않는다
      return !(one && !kind && [0, 1, 2].some((p) => p !== l.port && portKind(g, l.to, p) === res));
    };
    // 오래된 것부터. 받을 곳은 자원마다 따로 번갈아 고른다 — 양성자 · 중성자가 번갈아 나와도 한쪽이 한 곳으로만 몰리지 않는다
    rt.turns ??= {};
    let sent = false;
    for (const jam of [false, true]) for (const res of items) {
      if (sent) break;
      const start = rt.turns[res] ?? 0;
      let pick = -1;
      for (let k = 0; k < out.length && pick < 0; k++) if (fits(out[(start + k) % out.length], res, jam)) pick = (start + k) % out.length;
      if (pick < 0) continue;
      const l = out[pick];
      if (oneKind(g.main.cells[l.to]) && !portKind(g, l.to, l.port)) g.rt[l.to]!.lock[l.port] = res;
      takeItem(rt, res);
      g.flights.push({ from: i, to: l.to, port: l.port, res, t: 0, cells: wireLength(g.main, l), ...(l.out !== undefined ? { out: l.out } : {}), ...(jam ? { jam } : {}) });
      rt.turns[res] = (pick + 1) % out.length;
      rt.wait = interval;
      sent = true;
    }
  });
  const ahead = new Map<string, number>();
  g.flights = g.flights.filter((f) => {
    // 관 한 칸에 CELL_TIME. 관이 길면 첫 낱개가 늦게 닿고, 들어서는 간격(처리량)은 그대로다 (PRD 5.4)
    f.t += dt / (CELL_TIME * ((f.cells ?? 0) + 1));
    if (f.jam) {
      // 입구 앞에서 멈춘다. 뒤에 온 것은 앞 것 뒤에 한 줄로
      const key = linkKey(f), k = ahead.get(key) ?? 0;
      ahead.set(key, k + 1);
      f.t = Math.min(f.t, Math.max(0, 0.97 - k * JAM_GAP / ((f.cells ?? 0) + 1)));
      return true;
    }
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
  }, 0, surgeTree(g));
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
  const boosted = g.sky.boost > 0;
  tickSky(g, dt);
  if (boosted !== g.sky.boost > 0) refresh(g);
  for (const rt of g.rt) if (rt && rt.surge > 0) rt.surge = Math.max(0, rt.surge - dt);
  if (g.zoneSurge.length) g.zoneSurge = g.zoneSurge.filter((e) => (e.t -= dt) > 0);
  tickLoose(g, dt);
  const hand = tickManual(g, dt);
  refresh(g, dt);
  const res = g.last;
  g.energy += hand + res.fx.energy * dt;
  g.handIncome += (hand / dt - g.handIncome) * (1 - Math.exp(-dt / 8));
  // 천체 조립기에 낱개로 들어온 재료의 초당 평균 (30초). 손으로 넣는 양은 들쭉날쭉해 길게 잡는다. 천체가 바뀌면 처음부터
  const keep = 1 - Math.exp(-dt / 30);
  // 비어 있다가 처음 들어오면 평균을 새로 시작한다 (설계도를 놓은 뒤 첫 재료)
  if (!Object.keys(g.celHand).length && Object.keys(g.celIn).length) g.celW = 0;
  for (const r of new Set([...Object.keys(g.celHand), ...Object.keys(g.celIn)]) as Set<Res>) {
    const v = (g.celHand[r] ?? 0) + (((g.celIn[r] ?? 0) / dt) - (g.celHand[r] ?? 0)) * keep;
    if (v > 1e-6) g.celHand[r] = v; else delete g.celHand[r];
  }
  g.celW += (1 - g.celW) * keep;
  g.celIn = {};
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
    if (d.kind === 'manual_assembler') {
      for (const x of res.cells[i]!.ins) rt.part[x.res] = Math.min(1, (rt.part[x.res] ?? 0) + x.rate * dt);
      // 다 모인 것은 흐름이 멎어 있어도 자리가 나면 들어간다
      for (const r of Object.keys(rt.part) as Res[]) if (rt.part[r]! >= 1 - 1e-9 && acceptsItem(g, i, r)) { delete rt.part[r]; giveItem(g, i, r); }
    }
  });
  feedCel(g, res.fx.cel, dt);
  checkCel(g);
}

export const income = (g: Game) => g.last.fx.energy + g.handIncome;
/** 초당 생산량 (원소 화면 · 상단 바) */
export const madeRate = (g: Game, r: Res) => g.last.fx.made[r] ?? 0;
/** 지금 천체의 재료마다: 들어온 양 · 필요한 양 · 초당 유입 */
export function celGauges(g: Game): { res: Res; got: number; need: number; rate: number }[] {
  if (g.cel.k >= CEL_COUNT) return [];
  const need = celNeed(g.cel.k);
  // 자동 흐름 + 낱개로 넣은 것의 최근 평균
  return (Object.keys(need) as Res[]).map((r) => ({ res: r, got: g.cel.got[r] ?? 0, need: need[r]!, rate: (g.last.fx.cel[r] ?? 0) + (g.celHand[r] ?? 0) / Math.max(g.celW, 0.05) }));
}
/** 지금 천체가 왜 막혔나: 들어오지 않는 재료 하나와 그 까닭 (UI 11.2). 막힌 재료가 여럿이면 더 앞 단계에서 막힌 것.
 *  locked — 그 재료의 조합법을 아직 안 열었다 (node 는 트리의 그 노드 id)
 *  none — 열었지만 판에서 만드는 곳이 없다
 *  idle — 어딘가에서 만들지만 천체 조립기로 들어오지 않는다 */
export function celBlock(g: Game): { res: Res; why: 'locked' | 'none' | 'idle'; node?: string } | null {
  const stuck = celGauges(g).filter((x) => x.got < x.need * (1 - 1e-9) && !(x.rate > 0)).map((x) => x.res);
  // 판에서 만들 수 있는가: 생성기 · 조합법을 고른 조립기가 있거나, 핵자 조립기가 있고 그 재료도 판에서 나온다. 이미 쌓인 것도 친다
  const devs = g.main.cells.filter((c): c is Device => !!c);
  const can = (r: Res, seen = new Set<Res>()): boolean => {
    if (seen.has(r)) return false;
    seen.add(r);
    if (devs.some((d) => GEN_RES[d.kind] === r || (d.kind === 'assembler' && d.recipe === r))) return true;
    return HAND_RECIPES.includes(r) && recipeUnlocked(g.levels, r) && devs.some((d) => d.kind === 'manual_assembler' && (!d.recipe || d.recipe === r))
      && Object.keys(RECIPES[r]!).every((k) => can(k as Res, seen));
  };
  const makes = (r: Res) => (g.last.fx.made[r] ?? 0) > 0 || (g.void[r] ?? 0) >= 1 || g.flights.some((f) => f.res === r)
    || g.rt.some((x) => !!x && (x.queue.includes(r) || (x.store[r] ?? 0) >= 1)) || can(r);
  const locked = stuck.find((r) => !recipeUnlocked(g.levels, r) && NODE[`recipe_${r}`]);
  if (locked) return { res: locked, why: 'locked', node: `recipe_${locked}` };
  const none = stuck.find((r) => !makes(r));
  if (none) return { res: none, why: 'none' };
  return stuck.length ? { res: stuck[0], why: 'idle' } : null;
}
/** 천체 조립기로 재료를 보내는 장치가 보관함에도 이어져 출력이 나뉘는가 (판 전체에 놓인 천체 조립기만). 낱개는 n 등분이라 천체 쪽이 그만큼 느려진다 */
/** 천체 조립기로 가는 사슬(천체 조립기에 잇거나, 천체 조립기로 가는 조립기에 재료를 대는 장치) */
function celChain(g: Game): Set<number> {
  const at = findCel(g), out = new Set<number>();
  if (!at || at.path.length || g.cel.k >= CEL_COUNT) return out;
  const ls = g.last.links, todo = [at.cell];
  while (todo.length) {
    const t = todo.pop()!;
    for (const l of ls) if (l.to === t && l.from >= 0 && !out.has(l.from)) {
      out.add(l.from);
      const k = g.main.cells[l.from]?.kind;
      if (k === 'assembler' || k === 'manual_assembler') todo.push(l.from);
    }
  }
  return out;
}
/** 천체로 가는 사슬의 장치가 보관함에도 이어져 출력이 나뉘는 선들 */
export function celSplitLinks(g: Game): Link[] {
  const chain = celChain(g);
  return g.last.links.filter((l) => chain.has(l.from) && l.to >= 0 && isStore(g.main.cells[l.to]));
}
export const celSplit = (g: Game) => celSplitLinks(g).length > 0;
/** 천체로 가는 사슬에서 가득 찬 수동 생성기: 받는 조립기에 다른 재료가 모자라 밀렸다. res 가 밀린 것, lack 이 모자란 것 */
export function celJam(g: Game): { cell: number; res: Res; lack: Res } | null {
  const chain = celChain(g), wants = celGauges(g).filter((x) => x.got < x.need * (1 - 1e-9)).map((x) => x.res);
  for (const i of chain) {
    const d = g.main.cells[i], res = d && GEN_RES[d.kind];
    if (!d || !isManual(d.kind) || !res || g.rt[i]!.queue.length < g.stats.output_queue) continue;
    const r = wants.find((w) => RECIPES[w]?.[res]);
    const lack = r && (Object.keys(RECIPES[r]!) as Res[]).find((k) => k !== res);
    if (lack) return { cell: i, res, lack };
  }
  return null;
}
/** 지금 천체에 남은 재료가 핵자 하나만 필요로 하면 그것. 핵자 조립기가 자동이면 고르라고 알린다 (양성자만 드는 수소 등) */
export function handPickHint(g: Game): 'proton' | 'neutron' | null {
  const needs = (r: Res, n: Res): boolean => r === n || Object.keys(RECIPES[r] ?? {}).some((k) => k !== r && needs(k as Res, n));
  const left = celGauges(g).filter((x) => x.got < x.need * (1 - 1e-9)).map((x) => x.res);
  // 쿼크를 받는(또는 아직 아무것도 받지 않는) 핵자 조립기만 본다. 수소를 만드는 핵자 조립기는 고를 것이 없다
  const QUARK_SRC = ['manual_up', 'manual_down', 'gen_up', 'gen_down'];
  const nucleonMaker = (i: number) => { const ins = g.main.wires.filter((w) => w.to === i); return !ins.length || ins.some((w) => QUARK_SRC.includes(g.main.cells[w.from]?.kind ?? '')); };
  if (!left.length || !g.main.cells.some((c, i) => c?.kind === 'manual_assembler' && !c.recipe && nucleonMaker(i))) return null;
  const p = left.some((r) => needs(r, 'proton')), n = left.some((r) => needs(r, 'neutron'));
  return p && !n ? 'proton' : n && !p ? 'neutron' : null;
}
/** 지금 속도로 다 차기까지 남은 초. 들어오지 않는 재료가 있으면 Infinity */
export function celEta(g: Game): number {
  let t = 0;
  for (const x of celGauges(g)) { if (x.got >= x.need * (1 - 1e-9)) continue; if (!(x.rate > 0)) return Infinity; t = Math.max(t, (x.need - x.got) / x.rate); }
  return t;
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
  if (id === 'price_lock') lockPrices(g);
  g.events.push({ type: 'unlock', node: id });
  return true;
}
export function applyLevels(g: Game) {
  g.stats = statsOf(g.levels, g.cel.k);
  // 판 넓히기: 판 단계는 그대로 0 이고 판만 넓어진다. 연출은 공간 확장과 같다 (stage 0)
  if (g.stage === 0 && levelOf(g.levels, 'board_widen') > 0 && g.main.size < dimW(stageDim(0, true))) { grow(g, stageDim(0, true)); g.events.push({ type: 'expand', stage: 0 }); }
  while (g.stage < stageOf(g.levels)) expand(g);
  refresh(g);
}
/** 작은 판을 큰 판 n 의 가운데에 놓을 때 옮기는 칸 수. 가로는 짝수 칸만 옮겨 열 엇갈림이 그대로다 */
export const growOffset = (old: Dim, n: Dim) => ({ x: Math.floor((dimW(n) - dimW(old)) / 2) & ~1, y: Math.floor((dimH(n) - dimH(old)) / 2) });
/** 판을 n 으로 넓혀 지금 판을 그 가운데에 그대로 펼친다 */
function grow(g: Game, n: Dim) {
  const old = g.main, ow = old.size, w = dimW(n), { x: ox, y: oy } = growOffset(dimOf(old), n);
  const place = old.cells.map((_, i) => (Math.floor(i / ow) + oy) * w + (i % ow) + ox);
  const cells: (Device | null)[] = Array(dimCount(n)).fill(null), rt: (Runtime | null)[] = Array(dimCount(n)).fill(null);
  old.cells.forEach((c, i) => { if (inBoard(n, place[i])) { cells[place[i]] = c; rt[place[i]] = g.rt[i]; } });
  // 새 판 밖으로 나간 칸(12 × 9 → 위아래가 평평한 육각의 왼쪽 두 귀퉁이)의 장치는 가장 가까운 빈 칸으로 옮긴다. 선은 칸 번호로 따라간다
  old.cells.forEach((c, i) => {
    if (inBoard(n, place[i])) return;
    const from = toCube(n, place[i]);
    let best = -1, bd = Infinity;
    if (c) for (let j = 0; j < cells.length; j++) if (inBoard(n, j) && !cells[j] && !place.includes(j)) { const d = cubeDist(from, toCube(n, j)); if (d < bd) { bd = d; best = j; } }
    place[i] = best;
    if (best >= 0) { cells[best] = c; rt[best] = g.rt[i]; }
  });
  const at = (i: number) => (i < 0 ? i : place[i]);
  g.main = { ...dimFields(n), cells, wires: old.wires.map((x) => ({ ...x, from: at(x.from), to: at(x.to) })) };
  g.rt = rt;
  g.flights = g.flights.map((f) => ({ ...f, from: at(f.from), to: at(f.to) }));
  for (const l of g.loose) { l.x += ox * COL_STEP; l.y += oy; }
}
/** 공간 확장 한 번 (PRD 6.3). 지금까지의 판 전체가 새 판의 가운데 칸이 된다. 짝수면 조금 왼쪽 위.
 *  1 은 시작 판(8 × 6 · 12 × 9)을 위아래가 평평한 157칸 판의 가운데에 그대로 펼친다 (12 × 9 의 왼쪽 두 귀퉁이는 판 밖이라 그 장치는 가장 가까운 빈 칸으로). 2 부터는 판이 구역(벽 · 포트가 있는 설계)이 된다 */
export function expand(g: Game) {
  const s = g.stage + 1, old = g.main, n = stageDim(s);
  if (s === 1) grow(g, n);
  else {
    // 수동 장치의 낱개는 구역이 되면 돌지 않는다 (ROADMAP 결정 10). 보관함에 든 것은 구역 한 칸의 합으로 남는다
    const design = intern({ tier: s - 1, ...dimFields(dimOf(old)), cells: old.cells, wires: old.wires, supply: [null, null, null] });
    const center = midCell(n);
    const cells: (Device | null)[] = Array(dimCount(n)).fill(null), rt: (Runtime | null)[] = Array(dimCount(n)).fill(null);
    cells[center] = { kind: 'zone', rot: 0, design };
    const r = newRuntime();
    for (const x of g.rt) if (x) addAmounts(r.store, x.store, 1);
    rt[center] = r;
    g.main = { ...dimFields(n), cells, wires: [] };
    g.rt = rt;
    g.flights = [];
    g.loose = [];
  }
  g.stage = s;
  g.events.push({ type: 'expand', stage: s });
}
/** 에너지를 바로 정한다 (시험용 에너지 조절 패널, ROADMAP B110). 음수 · 수가 아닌 값은 0, 상한은 1e300 */
export function setEnergy(g: Game, value: number) {
  g.energy = Number.isFinite(value) ? Math.min(1e300, Math.max(0, value)) : value === Infinity ? 1e300 : 0;
}
/** 고정한 노드, 없으면 아직 안 산 것 중 에너지가 가장 싼 것 (UI U3.1).
 *  에너지 말고 다른 재료가 드는 노드는 그 재료를 이미 가졌거나 판이 모으고 있을 때만 앞에 둔다. 그런 노드가 없으면 가장 싼 것 */
export function nextGoal(g: Game): string | null {
  if (g.pinned) return g.pinned;
  // 판이 만들어 보관함 · 공허주머니에 쌓는 것만 센다. 다음 단계 재료로 바로 쓰이는 것은 모이지 않는다
  const fx = g.last.fx, kept = (r: Res) => (fx.stored[r] ?? 0) + (fx.voidIn[r] ?? 0) - (fx.voidOut[r] ?? 0) > 0;
  const coming = (r: CostRes, amount: number) => have(g, r) >= amount
    || (r === 'any_nucleon' ? kept('proton') || kept('neutron') : r !== 'energy' && kept(r));
  let best: string | null = null, low = Infinity, any: string | null = null, anyLow = Infinity;
  for (const n of NODES) {
    const c = nextCost(g.levels, n);
    if (!c || !requirementsMet(g.levels, n)) continue;
    const e = c.find((x) => x.res === 'energy')?.amount ?? 0;
    if (e < anyLow) { anyLow = e; any = n.id; }
    if (e < low && c.every((x) => x.res === 'energy' || coming(x.res, x.amount))) { low = e; best = n.id; }
  }
  return best ?? any;
}

/** 보관함을 비운다. 다 쓸 수 없는 재료 때문에 철거하지 못하는 일을 막는다 */
export const emptyStore = (g: Game, cell: number) => { const rt = g.rt[cell]; if (rt) rt.store = {}; };
export const discardVoid = (g: Game, r: Res) => { delete g.void[r]; };
export const storeBlocked = (g: Game, cell: number) => {
  const d = g.main.cells[cell];
  return !!d && hasStorage(d) && Object.values(g.rt[cell]!.store).some((x) => x > 0);
};
/** 천체 조립기에 재료가 들어 있어 철거할 수 없는가 */
export const celBlocked = (g: Game) => Object.values(g.cel.got).some((x) => x > 0);
export { isStore };
export const analysisOf = (g: Game, d: Design) => analyze(d, envOf(g));
