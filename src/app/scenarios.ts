// ?scenario=이름 으로 여는 상황들. 실제 저장은 건드리지 않는다.
import { BASIC_KINDS, ELEMENTS, MADE, RECIPES, RESOURCES, STAR_GOAL, ZONE1_DIM, ZONE1_W, START_DIM, stageDim, zoneDim, type Amounts, type Kind, type Res } from '../core/data';
import { RESULT, dimFields, intern, midCell, isStore, type Design, type Device, type Grid, type Wire } from '../core/design';
import { CELESTIALS, SUN, celNeed } from '../core/celestial';
import { madeRate, makeGame, newGame, newRuntime, refresh as refreshGame, START_CELL, statsOf, type Game } from '../core/game';
import { NODE, NODES, type Levels } from '../core/tree';
import { cubeAdd, dimCount, dimH, dimW, fromCube, inBoard, toCube, type Dim } from '../core/hex';

/** 칸을 차례로 채우고 조립기 재료를 알아서 잇는 작은 설계 도구. 선은 칸을 차지하지 않아 빈 칸부터 채운다 */
export class Builder {
  cells: (Device | null)[];
  wires: Wire[] = [];
  supply: (Res | null)[] = [null, null, null];
  /** 가로 칸 수 */
  readonly size: number;
  constructor(readonly dim: Dim, readonly tier?: number) { this.size = dimW(dim); this.cells = Array(dimCount(dim)).fill(null); }
  /** 판 안의 첫 빈 칸 (육각 판의 상자 귀퉁이는 건너뛴다) */
  private slot() { return this.cells.findIndex((c, i) => !c && inBoard(this.dim, i)); }
  /** 판 안의 비었는가 */
  free(i: number) { return i >= 0 && inBoard(this.dim, i) && !this.cells[i]; }
  add(d: Partial<Device> & { kind: Kind }, at = this.slot()): number {
    if (!this.free(at)) throw new Error(`칸 ${at} 에 놓을 수 없다`);
    this.cells[at] = { rot: 0, ...d };
    return at;
  }
  /** 같은 묶음은 입력 하나로 모인다. 보관함은 왼쪽 꼭짓점이 입력, 오른쪽 꼭짓점이 출력이다. out: 나가는 출력 포트 */
  wire(from: number[], to: number, port = 2, out = 0) {
    const store = (i: number) => i >= 0 && isStore(this.cells[i]);
    const p = store(to) ? 3 : port;
    for (const f of from) {
      const o = store(f) ? 0 : out;
      this.wires.push({ from: f, to, port: p, ...(o || store(f) ? { out: o } : {}) });
    }
  }
  /** 재료 묶음을 입력 세 곳에 하나씩 */
  asm(recipe: Res, ...inputs: number[][]): number {
    const a = this.add({ kind: 'assembler', recipe });
    inputs.forEach((f, k) => this.wire(f, a, k));
    return a;
  }
  many(kind: Kind, n: number) { return Array.from({ length: n }, () => this.add({ kind })); }
  grid(): Grid { return { ...dimFields(this.dim), cells: this.cells, wires: this.wires }; }
  design(): Design { return intern({ ...dimFields(this.dim), tier: this.tier!, cells: this.cells, wires: this.wires, supply: this.supply }); }
}
/** 가로 n 칸 판에서 (x, y) 칸 번호 */
const xy = (n: number, x: number, y: number) => y * n + x;
/** 칸 i 에서 세 축 좌표로 (dq, dr) 만큼 옮긴 칸 */
const rel = (n: Dim, i: number, dq: number, dr: number) => fromCube(n, cubeAdd(toCube(n, i), { q: dq, r: dr }));
/** 1단 구역(위아래가 평평한 육각, 17 × 13 상자)의 맨 아래 줄 가운데 칸 */
const LAST_CELL = (dimH(ZONE1_DIM) - 1) * ZONE1_W + (ZONE1_W - 1) / 2;
/** 1단 구역(위아래가 평평한 육각) 안의 수소 한 줄 블록 자리 (x0, y). 한 줄은 y · y + 2 줄만 써서 y · y + 1 두 줄을 맞물려 쌓는다. 왼쪽 묶음(4 ~ 8열) 6줄 · 오른쪽 묶음(10 ~ 14열) 3줄 */
export const LINE_SPOTS: readonly (readonly [number, number])[] = [[4, 0], [4, 1], [4, 4], [4, 5], [4, 8], [4, 9], [10, 3], [10, 4], [10, 7]];
export const zone = (design: Design, name?: string): Device => ({ kind: 'zone', rot: 0, design, ...(name ? { name } : {}) });

/** 수소 한 줄 블록 (가로 6 · 세로 3):
 *  y   — 업 · 업 · 전자.  업쿼크는 양성자 조립기 왼위 입력, 전자는 수소 조립기 왼위 입력으로
 *  y+2 — 다운 · 양성자 조립기 · 수소 조립기.  다운쿼크는 양성자 조립기 왼쪽, 양성자는 수소 조립기 왼쪽으로 (입력은 꼭짓점: 0 왼쪽 · 1 왼아래 · 2 왼위) */
export function hydrogenLine(b: Builder, x0: number, y: number, asm = true) {
  const at = (x: number, yy: number) => yy * b.size + x0 + x;
  const u = [b.add({ kind: 'gen_up' }, at(0, y)), b.add({ kind: 'gen_up' }, at(2, y))], e = b.add({ kind: 'gen_electron' }, at(4, y)), d = b.add({ kind: 'gen_down' }, at(0, y + 2));
  const p = asm ? b.add({ kind: 'assembler', recipe: 'proton' }, at(2, y + 2)) : -1, h = asm ? b.add({ kind: 'assembler', recipe: 'hydrogen' }, at(4, y + 2)) : -1;
  return { u, d, e, p, h };
}
/** 한 줄을 그 줄의 조립기(또는 k 줄의 조립기)에 잇는다 */
export function wireLine(b: Builder, x: ReturnType<typeof hydrogenLine>, k = x) { b.wire(x.u, k.p, 2); b.wire([x.d], k.p, 0); b.wire([x.e], k.h, 2); }
/** 1단 수소 구역. lines 는 초당 수소(줄 수, 8 까지), asms 는 양성자 · 수소 조립기 쌍.
 *  줄은 왼쪽 · 오른쪽 두 묶음에 4줄씩 3칸 간격으로 쌓는다. keep 이면 구역 안 보관함에 모으고(사본마다 저마다 쌓는다), 아니면 결과구로 낸다 */
export function hydrogenZone(lines: number, asms = lines, keep = false): Design {
  const b = new Builder(ZONE1_DIM, 1);
  const rows = Array.from({ length: lines }, (_, i) => hydrogenLine(b, LINE_SPOTS[i][0], LINE_SPOTS[i][1], i < asms));
  // 보관함은 판 맨 아래 꼭짓점 칸
  const box = keep ? b.add({ kind: 'storage' }, LAST_CELL) : -1;
  // 조립기가 모자라는 줄은 앞 줄의 조립기에 잇는다
  rows.forEach((x, i) => wireLine(b, x, rows[i % asms]));
  for (const k of rows.slice(0, asms)) { b.wire([k.p], k.h, 0); if (keep) b.wire([k.h], box); else b.wire([k.h], RESULT, 0, 0); }
  return b.design();
}
/** 한 단 아래 구역을 칸 전체에 깐다 (판 전체 복사와 같다). wire 면 모두 결과구로 모은다 */
export function stack(inner: Design, wire = true): Design {
  const t = inner.tier + 1, b = new Builder(zoneDim(t), t);
  for (let i = 0; i < b.cells.length; i++) if (b.free(i)) { const c = b.add(zone(inner), i); if (wire) b.wire([c], RESULT, 0); }
  return b.design();
}
/** 판 단계 stage 의 판을 같은 구역으로 가득 채운다. first 는 1단 구역 */
function filled(stage: number, levels: Levels, first: Design, wire = false, skip: number[] = []): Game {
  let d = first;
  while (d.tier < stage - 1) d = stack(d, wire);
  const n = stageDim(stage), cells: (Device | null)[] = Array(dimCount(n)).fill(null);
  for (let i = 0; i < cells.length; i++) if (!skip.includes(i) && inBoard(n, i)) cells[i] = zone(d);
  return makeGame({ main: { ...dimFields(n), cells, wires: [] }, levels, registered: ['proton', 'hydrogen'] });
}

/** 노드와 그 선행을 모두 산 상태 */
export function levelsFor(...ids: string[]): Levels {
  const lv: Levels = {};
  const visit = (id: string, min: number) => {
    if ((lv[id] ?? 0) >= min) return;
    lv[id] = min;
    for (const r of NODE[id].requires.all) visit(r.node, r.minLevel);
  };
  for (const s of ids) { const [id, l] = s.split(':'); visit(id, l ? Number(l) : NODE[id].maxLevel); }
  return lv;
}
/** 초반 안내를 마친 상태. 안내는 쿼크 대기열 증가를 사면 끝난다 (PRD 10.1) */
/** 초반 안내를 마친 것: 쿼크 대기열 1 과 확장 둘 (B108) */
const GUIDE_DONE = ['quark_queue:1', 'manual_quark_expand', 'hand_assembler_expand'];
const BASE = ['void_io_speed', 'void_capacity', 'storage', ...GUIDE_DONE];

/** 원소 사다리 하나를 처음부터 끝까지 1단 구역 판(위아래가 평평한 육각)에서 만든다 (생성기 · 조립기 26대).
 *  선이 많아 관으로 엮지 않고 공허주머니를 허브로 쓴다: 조립기마다 입력에 출구를, 출력에 입구를 맞붙인다 (관 칸 없이 이어진다).
 *  공허주머니에는 처음부터 재료를 조금씩 넣어 두어 사다리 전체가 바로 돈다 */
function elementBoard(): Game {
  const levels = levelsFor('recipe_iron', 'recipe_nitrogen', 'expand_1', 'device_limit:1', 'quark_production:10', 'electron_production:10', ...BASE);
  const n = ZONE1_W, b = new Builder(ZONE1_DIM), at = (x: number, y: number) => (x >= 0 && y >= 0 && x < n && y < n ? y * n + x : -1);
  // 조립기마다 위 · 왼쪽 둘에 출구, 오른쪽에 입구 (3 × 3 자리를 육각 판 안에 깐다). 헬륨은 사다리 전체가 먹어 둘
  const list: Res[] = ['proton', 'neutron', 'helium', ...ELEMENTS];
  const spots = [[0, -1], [-1, 0], [-1, 1]] as const;
  const fits = (x: number, y: number) => [[0, 0], [1, 0], ...spots].every(([dx, dy]) => b.free(at(x + dx, y + dy)));
  // 위에서부터 차례로, 자리(조립기 · 입구 · 출구 셋)가 비어 있는 곳마다 깐다. 자리끼리는 맞붙어도 된다
  const room: [number, number][] = [];
  const taken = new Set<number>();
  for (let y = 0; y < dimH(ZONE1_DIM) && room.length < list.length; y++) for (let x = 0; x < n && room.length < list.length; x++) {
    const at5 = [[0, 0], [1, 0], ...spots].map(([dx, dy]) => at(x + dx, y + dy));
    if (fits(x, y) && at5.every((i) => !taken.has(i))) { room.push([x, y]); at5.forEach((i) => taken.add(i)); }
  }
  if (room.length < list.length) throw new Error('원소 사다리 자리가 모자란다');
  list.forEach((r, k) => {
    const [x, y] = room[k], a = b.add({ kind: 'assembler', recipe: r }, at(x, y));
    (Object.keys(RECIPES[r]!) as Res[]).forEach((res, port) => { const [dx, dy] = spots[port]; b.wire([b.add({ kind: 'void_out', res }, at(x + dx, y + dy))], a, port); });
    b.wire([a], b.add({ kind: 'void_in' }, at(x + 1, y)), 2);
  });
  // 생성기 여섯은 남은 자리에서 바로 아래 입구로
  let k = 0;
  for (const kind of ['gen_up', 'gen_up', 'gen_down', 'gen_down', 'gen_electron', 'gen_electron'] as const) {
    while (!(b.free(k) && b.free(k + n))) k++;
    b.wire([b.add({ kind }, k)], b.add({ kind: 'void_in' }, k + n), 2);
  }
  const g = makeGame({ main: b.grid(), levels, energy: 1e30, cel: { k: 7, got: {} } });
  g.void = Object.fromEntries((['up_quark', 'down_quark', 'electron', 'proton', 'neutron', ...ELEMENTS] as Res[]).map((r) => [r, 1000]));
  refreshGame(g);
  return g;
}

/** 장기 페이스에서 태양이 완성될 때의 생산량 레벨 */
const END_LEVEL = 40;
/** 마지막 판(9단, 한 변 9 육각)의 한 칸에 태양 설계도 (가운데 오른쪽 아래). 나머지 구역은 모두 결과구로 수소를 내서 태양에 붓는다 */
const STAR_CELL = rel(zoneDim(9), midCell(zoneDim(9)), 1, 1);
function starBoard(ready: number): Game {
  const levels = { ...Object.fromEntries(NODES.map((n) => [n.id, n.maxLevel])), quark_production: END_LEVEL, electron_production: END_LEVEL };
  const g = filled(9, levels, hydrogenZone(5), true, [STAR_CELL]);
  const main = { ...g.main, cells: g.main.cells.slice(), wires: g.main.cells.flatMap((c, i) => (c ? [{ from: i, to: STAR_CELL, port: 2 }] : [])) };
  main.cells[STAR_CELL] = { kind: 'celestial', rot: 0 };
  const rt = g.rt.slice();
  rt[STAR_CELL] = newRuntime();
  return makeGame({ ...g, main, rt, energy: 1e57, registered: [...RESOURCES.filter((r) => r !== 'sun')], cel: { k: SUN, got: { hydrogen: ready } }, celAt: CELESTIALS.slice(0, SUN).map((_, i) => i * 400) });
}
/** k 번째 천체를 만드는 중: 재료가 frac 만큼 찼다 */
const partial = (k: number, frac: number): Amounts => Object.fromEntries(Object.entries(celNeed(k)).map(([r, n]) => [r, n * frac]));

/** 시작 판(한 변 5 육각): 업 · 다운 수동 생성기를 가운데 핵자 조립기에 이었다 (조립기의 왼쪽 위 · 왼쪽 아래) */
export const HAND_UP = rel(START_DIM, START_CELL, -1, -1), HAND_DOWN = rel(START_DIM, START_CELL, -1, 1);
function handBoard() {
  const b = new Builder(stageDim(0));
  b.add({ kind: 'manual_up' }, HAND_UP); b.add({ kind: 'manual_down' }, HAND_DOWN); b.add({ kind: 'manual_assembler' }, START_CELL);
  b.wire([HAND_UP], START_CELL, 2); b.wire([HAND_DOWN], START_CELL, 1);
  return { main: b.grid(), rt: b.cells.map((c) => (c ? newRuntime(true) : null)) };
}

function gallery(): Game {
  const b = new Builder(ZONE1_DIM);
  // 9 × 7 자리를 육각 판 가운데쯤에 둔다
  const n = ZONE1_W, xy = (_: number, x: number, y: number) => (y + 4) * n + x + 4;
  const at0 = xy(n, 0, 0);
  BASIC_KINDS.filter((k) => k !== 'celestial').forEach((kind, i) => b.add({ kind, recipe: kind === 'assembler' ? 'hydrogen' : undefined, res: kind === 'void_out' ? 'helium' : undefined }, i < 6 ? xy(n, i, 0) : xy(n, i - 6, 1)));
  for (let r = 0; r < 6; r++) b.add({ kind: 'assembler', rot: r, recipe: 'proton' }, xy(n, r, 3));
  ELEMENTS.forEach((r, i) => b.add({ kind: 'assembler', recipe: r }, xy(n, i % 9, 5 + Math.floor(i / 9))));
  const levels = Object.fromEntries(NODES.filter((n) => !n.id.startsWith('expand_') || n.id === 'expand_1').map((n) => [n.id, 1]));
  const g = makeGame({ main: b.grid(), levels, energy: 1e6 });
  g.rt[at0]!.queue = ['up_quark', 'up_quark', 'up_quark'];
  g.rt[at0 + 1]!.queue = ['down_quark'];
  g.rt[at0 + 2]!.queue = ['electron', 'electron'];
  g.rt[at0 + 3]!.queue = ['proton', 'neutron', 'hydrogen', 'helium'];
  g.rt[at0 + 3]!.slots = ['up_quark', 'up_quark'];
  return g;
}
/** 3단 판(4 × 4)에 구역 썸네일 여러 가지: 빈 · 조금 · 절반 · 가득, 결과물마다, 막힌 것 */
function zoneGallery(): Game {
  const h = hydrogenZone(1), full = new Builder(ZONE1_DIM, 1), half = new Builder(ZONE1_DIM, 1), stuck = new Builder(ZONE1_DIM, 1);
  // 채움은 장치 한도(24) 대비: 가득 24 · 절반 12 · 조금(수소 한 줄) 6
  for (let i = 0; i < 24; i++) full.add({ kind: 'gen_up' });
  for (let i = 0; i < 12; i++) half.add({ kind: 'gen_electron' });
  full.wire([0], RESULT, 0); half.wire([0], RESULT, 0);
  { const x = hydrogenLine(stuck, ...LINE_SPOTS[0]); stuck.wire(x.u, x.p, 0); stuck.wire([x.d], x.p, 2); } // 양성자를 내보낼 곳이 없어 막힌다
  const kids = [h, full.design(), half.design(), stuck.design()];
  const two = (k: Design) => { const b = new Builder(zoneDim(2), 2); b.wire([b.add(zone(k))], RESULT, 0); return b.design(); };
  const b = new Builder(stageDim(3));
  kids.forEach((k) => b.add(zone(two(k))));
  b.add(zone(stack(h))); b.add(zone(stack(full.design())));
  return makeGame({ main: b.grid(), levels: levelsFor('expand_3', 'storage', ...BASE), energy: 1e9, registered: ['proton', 'hydrogen'] });
}

/** 판이 이미 만들고 있는 핵자 · 원소는 발견한 것으로 둔다. 열자마자 발견 카드가 쏟아지지 않게 */
function known(g: Game): Game {
  for (const r of MADE) if (!g.registered.includes(r) && madeRate(g, r) > 0) g.registered.push(r);
  return g;
}
/** 원소 사다리 판에서 붕소까지만 발견한 상태. 열면 탄소부터 발견 카드가 줄을 선다 */
function discoveryBoard(): Game {
  const g = elementBoard();
  g.registered = MADE.slice(0, MADE.indexOf('carbon'));
  return g;
}
/** 1단 구역 판에 자동 수소 줄 하나 (왼쪽 위 블록, (2, 3) 부터) → 수소 조립기 오른쪽 옆의 공허주머니 입구나 보관함 */
const A0 = xy(ZONE1_W, 2, 3), W1 = ZONE1_W;
export const AUTO = { u: [A0, A0 + 2], e: A0 + 4, d: A0 + 2 * W1, p: A0 + 2 * W1 + 2, h: A0 + 2 * W1 + 4, sink: A0 + 2 * W1 + 6 };
function autoBoard(levels: Levels, energy: number, keep = false): Game {
  const b = new Builder(ZONE1_DIM);
  const x = hydrogenLine(b, 2, 3);
  wireLine(b, x); b.wire([x.p], x.h, 0);
  b.wire([x.h], b.add({ kind: keep ? 'storage' : 'void_in' }, AUTO.sink), 0);
  return makeGame({ main: b.grid(), levels, energy, registered: ['proton', 'hydrogen'] });
}

/** 빅뱅 시나리오의 천체 조립기 자리: 핵자 조립기의 오른쪽 아래 */
export const BIG_CEL = rel(START_DIM, START_CELL, 1, 0);
/** 빅뱅 시나리오의 기초 보관함 자리 */
const BIG_BOX = rel(START_DIM, START_CELL, 3, -2);
const LIST: Record<string, { text: string; make: () => Game }> = {
  start: { text: '새 게임 (한 변 5 육각 판)', make: newGame },
  generators: {
    text: '생성기를 놓고 이은 직후 (기초 보관함 전)', make: () => {
      return makeGame({ ...handBoard(), levels: levelsFor('manual_quark_generator'), energy: 3, registered: ['proton'] });
    },
  },
  connect: { text: '초반 안내를 마치고 전자 · 수소까지 해금', make: () => makeGame({ ...handBoard(), energy: 120, levels: levelsFor('recipe_hydrogen', ...GUIDE_DONE), registered: ['proton'] }) },
  auto: { text: '1단 구역 판, 자동 수소 한 줄 → 공허주머니', make: () => autoBoard(levelsFor('expand_1', 'assembler', 'auto_click', 'void_pouch', 'void_io_speed:1', ...GUIDE_DONE), 600) },
  expand2: {
    text: '공간 확장 2 직전 (1단 구역 판에 수소 줄 · 보관함, 에너지 넉넉)', make: () => autoBoard(levelsFor('expand_1', 'assembler', 'storage', ...BASE), 20000, true),
  },
  zone2: {
    text: '공간 확장 2 직후, 가운데 B2 에 수소 구역', make: () => {
      const n = stageDim(2), cells: (Device | null)[] = Array(dimCount(n)).fill(null);
      cells[4] = zone(hydrogenZone(4, 4, true));
      return makeGame({ main: { ...dimFields(n), cells, wires: [] }, levels: levelsFor('expand_2', ...BASE), energy: 20000, registered: ['proton', 'hydrogen'] });
    },
  },
  zone3: { text: '공간 확장 3, 수소 구역으로 채운 판', make: () => { const g = filled(3, levelsFor('expand_3', 'recipe_helium', ...BASE), hydrogenZone(4, 4, true)); g.energy = 5e7; return g; } },
  depth6: { text: '6단 판 (생산량 Lv.16)', make: () => { const g = filled(6, levelsFor('expand_6', 'recipe_silicon', 'recipe_nitrogen', 'device_limit', 'quark_production:16', 'electron_production:16', ...BASE), hydrogenZone(8, 8, true)); g.cel = { k: 7, got: {} }; g.energy = 1e38; return g; } },
  depth9: { text: '마지막 판 9단 (생산량 Lv.40)', make: () => { const g = filled(9, levelsFor('expand_9', 'recipe_iron', 'recipe_nitrogen', 'device_limit', `quark_production:${END_LEVEL}`, `electron_production:${END_LEVEL}`, ...BASE), hydrogenZone(8, 8, true)); g.cel = { k: 13, got: {} }; g.energy = 1e57; return g; } },
  zones: { text: '구역 썸네일 모음 (3단 판)', make: zoneGallery },
  elements: { text: '원소 17종을 모두 만드는 판', make: elementBoard },
  star: { text: '태양 설계도에 붓는 중 (37%)', make: () => starBoard(STAR_GOAL * 0.372) },
  ending: {
    text: '태양 완성 10초 전', make: () => {
      const g = starBoard(0);
      g.cel.got.hydrogen = STAR_GOAL - g.last.fx.cel.hydrogen! * 10;
      // 10초 유입이 반올림에 묻히지 않게 확인한다
      if (!(g.cel.got.hydrogen < STAR_GOAL)) throw new Error('엔딩 시나리오 수치 오류');
      return g;
    },
  },
  gallery: { text: '모든 장치와 상태 모음', make: gallery },
  bigbang: {
    text: '빅뱅 3분: 천체 조립기를 열고 시작 판에 설계도를 놓았다 (양성자 40%)', make: () => {
      const h = handBoard(), cells = h.main.cells.slice();
      cells[BIG_CEL] = { kind: 'celestial', rot: 0 }; cells[BIG_BOX] = { kind: 'manual_storage', rot: 0 };
      const rt = h.rt.slice(); rt[BIG_CEL] = newRuntime(); rt[BIG_BOX] = newRuntime(true);
      return makeGame({ main: { ...h.main, cells, wires: [...h.main.wires, { from: START_CELL, to: BIG_CEL, port: 0 }] }, rt, energy: 40, levels: levelsFor('celestial_assembler', ...GUIDE_DONE), registered: ['proton', 'neutron'], cel: { k: 0, got: { proton: 28, neutron: 2 } } });
    },
  },
  snowflake: {
    text: '눈송이 설계도를 든 1단 화면 (3 × 3, 공간 확장 5)', make: () => {
      const g = filled(5, levelsFor('expand_5', 'recipe_oxygen', 'celestial_assembler', 'quark_production:10', 'electron_production:10', ...BASE), hydrogenZone(4, 4, true));
      g.cel = { k: 4, got: {} }; g.celAt = [0, 60, 120, 180]; g.energy = 1e20;
      return g;
    },
  },
  halley: {
    text: '핼리 혜성: 3단 화면의 2단 구역 칸에 조립기, 63% (공간 확장 8)', make: () => {
      const g = filled(3, levelsFor('expand_3', 'recipe_carbon', 'recipe_oxygen', 'celestial_assembler', 'device_limit', 'quark_production:28', 'electron_production:28', ...BASE), hydrogenZone(8, 8), true, [5]);
      const main = { ...g.main, cells: g.main.cells.slice(), wires: [...g.main.wires, { from: 1, to: 5, port: 0 }, { from: 6, to: 5, port: 2 }, { from: 10, to: 5, port: 1 }] };
      main.cells[5] = { kind: 'celestial', rot: 0 };
      const rt = g.rt.slice(); rt[5] = newRuntime();
      return makeGame({ ...g, main, rt, stage: 3, energy: 2e42, cel: { k: 8, got: partial(8, 0.63) }, celAt: [0, 60, 120, 180, 240, 300, 360, 420] });
    },
  },
  sky: {
    text: '목성까지 만든 판: 별똥별 · 혜성 · 유성우가 지나간다', make: () => {
      const g = filled(5, levelsFor('expand_5', 'celestial_assembler', 'auto_click', 'auto_click_mult:3', 'quark_production:12', 'electron_production:12', ...BASE), hydrogenZone(4, 4, true));
      g.cel = { k: 13, got: {} }; g.celAt = CELESTIALS.slice(0, 13).map((_, i) => i * 300); g.energy = 1e30;
      g.stats = statsOf(g.levels, 13); g.sky.star = 2; g.sky.comet = 5;
      return g;
    },
  },
  storage: {
    text: '보관함 하나에서 세 재료를 따로 내보내 1m 바위 조립기에 대기', make: () => {
      const b = new Builder(ZONE1_DIM);
      const box = b.add({ kind: 'storage', io: ['out', 'out', null, 'in', null, 'out'], outs: ['oxygen', 'magnesium', null, null, null, 'silicon'] }, xy(ZONE1_W, 6, 6));
      const cel = b.add({ kind: 'celestial', rot: 0, span: 4 }, xy(ZONE1_W, 10, 7));
      b.wires.push({ from: box, to: cel, port: 0, out: 0 }, { from: box, to: cel, port: 0, out: 1 }, { from: box, to: cel, port: 0, out: 5 });
      const g = makeGame({ main: b.grid(), levels: levelsFor('expand_1', 'celestial_assembler', 'storage', 'recipe_silicon', ...BASE), energy: 1e30, cel: { k: 6, got: partial(6, 0.3) }, celAt: [0, 60, 120, 180, 240, 300], built: ['manual_up', 'manual_down', 'manual_assembler', 'manual_storage'] });
      // 들어 있는 만큼 1초 안에 흘러가므로 조금만 담아 둔다
      g.rt[box]!.store = { oxygen: 8e25, magnesium: 2.4e25, silicon: 1.2e25 };
      return g;
    },
  },
};
export const SCENARIOS: Record<string, { text: string; make: () => Game }> = {
  ...Object.fromEntries(Object.entries(LIST).map(([k, v]) => [k, { ...v, make: () => known(v.make()) }])),
  discovery: { text: '원소 사다리 판, 탄소부터 첫 발견 카드', make: discoveryBoard },
};
