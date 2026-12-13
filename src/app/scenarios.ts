// ?scenario=이름 으로 여는 상황들. 실제 저장은 건드리지 않는다.
import { BASIC_KINDS, ELEMENTS, MADE, MAIN_SIZE, RECIPES, RESOURCES, STAR_GOAL, type Kind, type Res } from '../core/data';
import { RESULT, intern, type Design, type Device, type Grid, type Wire } from '../core/design';
import { madeRate, makeGame, newGame, newRuntime, type Game } from '../core/game';
import { NODE, NODES, type Levels } from '../core/tree';

/** 칸을 차례로 채우고 조립기 재료를 알아서 잇는 작은 설계 도구 */
export class Builder {
  cells: (Device | null)[];
  wires: Wire[] = [];
  supply: (Res | null)[] = [null, null, null];
  constructor(readonly size: number, readonly tier?: number) { this.cells = Array(size * size).fill(null); }
  add(d: Partial<Device> & { kind: Kind }, at = this.cells.indexOf(null)): number {
    if (at < 0 || this.cells[at]) throw new Error('빈 칸이 없다');
    this.cells[at] = { rot: 0, ...d };
    return at;
  }
  /** 같은 묶음은 입력 하나로 모인다 */
  wire(from: number[], to: number, port = 2) { for (const f of from) this.wires.push({ from: f, to, port }); }
  /** 재료 묶음을 입력 세 곳에 하나씩 */
  asm(recipe: Res, ...inputs: number[][]): number {
    const a = this.add({ kind: 'assembler', recipe });
    inputs.forEach((f, p) => this.wire(f, a, p));
    return a;
  }
  many(kind: Kind, n: number) { return Array.from({ length: n }, () => this.add({ kind })); }
  grid(): Grid { return { size: this.size, cells: this.cells, wires: this.wires }; }
  design(): Design { return intern({ size: this.size, tier: this.tier!, cells: this.cells, wires: this.wires, supply: this.supply }); }
}
const warp = (design: Design, bp?: number): Device => ({ kind: 'warp', rot: 0, design, ...(bp ? { bp } : {}) });

/** 수소 장치. lines 는 초당 수소, asms 는 양성자 · 수소 조립기 수 */
export function hydrogenDesign(size: number, lines: number, asms = 1): Design {
  const b = new Builder(size, 1);
  const u = b.many('gen_up', lines * 2), d = b.many('gen_down', lines), e = b.many('gen_electron', lines);
  const p = Array.from({ length: asms }, () => b.asm('proton', u, d));
  for (let i = 0; i < asms; i++) b.wire([b.asm('hydrogen', p, e)], RESULT, 0);
  return b.design();
}
/** 앞 단계 장치를 칸 전체에 깔고 결과로 모은다 */
export function stack(inner: Device, size = inner.design!.size): Design {
  const b = new Builder(size, inner.design!.tier + 1);
  for (let i = 0; i < size * size; i++) b.wire([b.add(inner)], RESULT, 0);
  return b.design();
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
const GUIDE_DONE = 'quark_queue:1';
const BASE = ['void_io_speed', 'void_capacity', 'storage', GUIDE_DONE];

/** 앞 단계를 겹친 청사진 목록과 함께 판을 채운다 */
function stacked(depth: number, size: number, levels: Levels, first: Design, fill = 60): Game {
  const main = new Builder(MAIN_SIZE);
  const bps = [{ id: 1, name: '수소 생성기', design: first }];
  for (let t = 2; t <= depth; t++) bps.push({ id: t, name: `수소 생성기 ${t}`, design: stack(warp(bps[t - 2].design, t - 1), size) });
  const top = bps[depth - 1];
  const s = main.add({ kind: 'storage' }, 99);
  for (let i = 0; i < fill; i++) main.wire([main.add(warp(top.design, top.id))], s);
  return makeGame({ main: main.grid(), levels, blueprints: bps, nextBp: depth + 1, registered: ['proton', 'hydrogen'] });
}

/** 원소 사다리 하나를 처음부터 끝까지 판 위 배선으로 만든다 */
function elementBoard(): Game {
  const levels = levelsFor('recipe_iron', 'recipe_nitrogen', 'warp_2', 'assembly_ratio_2', 'warp_interior', 'quark_production:10', 'electron_production:10', ...BASE);
  const nucleon = (r: Res) => {
    const b = new Builder(5, 1);
    b.wire([b.asm(r, b.many('gen_up', r === 'proton' ? 8 : 4), b.many('gen_down', r === 'proton' ? 4 : 8))], RESULT, 0);
    return b.design();
  };
  const bps = [
    { id: 1, name: '양성자 생성기', design: nucleon('proton') },
    { id: 2, name: '중성자 생성기', design: nucleon('neutron') },
  ];
  const el = new Builder(5, 1);
  for (const e of el.many('gen_electron', 8)) el.wire([e], RESULT, 0);
  bps.push({ id: 3, name: '전자 생성기', design: el.design() });
  const b = new Builder(MAIN_SIZE);
  const put = (id: number, n: number) => Array.from({ length: n }, () => b.add(warp(bps[id - 1].design, id)));
  const src: Partial<Record<Res, number[]>> = { proton: put(1, 12), neutron: put(2, 12), electron: put(3, 5) };
  for (const r of ELEMENTS) {
    const ins = (Object.keys(RECIPES[r]!) as Res[]).map((k) => src[k]!);
    // 헬륨은 사다리 전체가 먹는다
    src[r] = Array.from({ length: r === 'helium' ? 4 : 1 }, () => b.asm(r, ...ins));
  }
  for (const r of ELEMENTS) b.wire(src[r]!, b.add({ kind: 'storage' }));
  return makeGame({ main: b.grid(), levels, blueprints: bps, nextBp: 4, energy: 1e30 });
}

/** 장기 페이스에서 태양이 완성될 때의 생산량 레벨 */
const END_LEVEL = 40;
function starBoard(ready: number): Game {
  // 트리 최대치의 판에 항성만 거의 채워 둔다. 생산량은 장기 페이스가 태양에 닿는 Lv.40
  const levels = { ...Object.fromEntries(NODES.map((n) => [n.id, n.maxLevel])), quark_production: END_LEVEL, electron_production: END_LEVEL };
  const g = stacked(10, 5, levels, hydrogenDesign(5, 5, 2), 60);
  const main = { ...g.main, cells: g.main.cells.slice(), wires: g.main.wires.map((w) => ({ ...w, to: 98 })) };
  main.cells[98] = { kind: 'star', rot: 0 };
  const rt = g.rt.slice();
  rt[98] = newRuntime();
  rt[98].star = ready;
  return makeGame({ ...g, main, rt, energy: 1e57, registered: [...RESOURCES] });
}

/** 업 · 다운 수동 생성기를 조립기에 이은 판 */
function handBoard() {
  const b = new Builder(MAIN_SIZE);
  b.add({ kind: 'manual_up' }, 33); b.add({ kind: 'manual_down' }, 53); b.add({ kind: 'manual_assembler' }, 45);
  b.wire([33], 45, 0); b.wire([53], 45, 1);
  return { main: b.grid(), rt: b.cells.map((c) => (c ? newRuntime(true) : null)) };
}

function gallery(): Game {
  const b = new Builder(MAIN_SIZE);
  BASIC_KINDS.forEach((kind, i) => b.add({ kind, recipe: kind === 'assembler' ? 'hydrogen' : undefined, res: kind === 'void_out' ? 'helium' : undefined }, i < 6 ? i : i + 4));
  for (let r = 0; r < 4; r++) b.add({ kind: 'assembler', rot: r, recipe: 'proton' }, 30 + r);
  let d = hydrogenDesign(3, 1);
  for (let t = 1; t <= 10; t++) { b.add(warp(d, t === 3 ? 1 : undefined), 49 + t); if (t < 10) d = stack(warp(d), 3); }
  ELEMENTS.forEach((r, i) => b.add({ kind: 'assembler', recipe: r }, 70 + i));
  const levels = Object.fromEntries(NODES.filter((n) => n.id !== 'warp_interior').map((n) => [n.id, 1]));
  const g = makeGame({ main: b.grid(), levels, blueprints: [{ id: 1, name: '고친 설계', design: hydrogenDesign(3, 1) }], energy: 1e6 });
  g.rt[0]!.queue = ['up_quark', 'up_quark', 'up_quark'];
  g.rt[1]!.queue = ['down_quark'];
  g.rt[2]!.queue = ['electron', 'electron'];
  g.rt[3]!.queue = ['proton', 'neutron', 'hydrogen', 'helium'];
  g.rt[3]!.slots = ['up_quark', 'up_quark'];
  return g;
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

const LIST: Record<string, { text: string; make: () => Game }> = {
  start: { text: '새 게임', make: newGame },
  generators: {
    text: '생성기를 놓고 이은 직후 (기초 보관함 전)', make: () => {
      return makeGame({ ...handBoard(), levels: levelsFor('manual_quark_generator'), energy: 3, registered: ['proton'] });
    },
  },
  connect: { text: '초반 안내를 마치고 전자 · 수소까지 해금', make: () => makeGame({ ...handBoard(), energy: 120, levels: levelsFor('recipe_hydrogen', GUIDE_DONE), registered: ['proton'] }) },
  auto: {
    text: '자동 수소 한 줄 → 공허주머니', make: () => {
      const b = new Builder(MAIN_SIZE);
      const u = b.many('gen_up', 2), d = b.many('gen_down', 1), e = b.many('gen_electron', 1);
      const h = b.asm('hydrogen', [b.asm('proton', u, d)], e);
      b.wire([h], b.add({ kind: 'void_in' }));
      return makeGame({ main: b.grid(), levels: levelsFor('assembler', 'auto_click', 'void_pouch', 'void_io_speed:1', GUIDE_DONE), energy: 600, registered: ['proton', 'hydrogen'] });
    },
  },
  warp1: { text: '공간 왜곡 1단계 해금 직후, 빈 장치 하나', make: () => { const b = new Builder(MAIN_SIZE); b.add(warp(new Builder(3, 1).design()), 44); return makeGame({ main: b.grid(), levels: levelsFor('warp_1', 'storage', 'void_capacity', GUIDE_DONE), energy: 20000, registered: ['proton', 'hydrogen'] }); } },
  warp2: { text: '2단계, 1단계 수소 장치로 채운 판', make: () => { const g = stacked(1, 3, levelsFor('warp_2', 'recipe_helium', ...BASE), hydrogenDesign(3, 1), 40); g.energy = 5e7; return g; } },
  depth6: { text: '6단계 (내부 5 × 5, 생산량 Lv.16)', make: () => { const g = stacked(6, 5, levelsFor('warp_6', 'warp_interior', 'assembly_ratio_2', 'recipe_silicon', 'recipe_nitrogen', 'quark_production:16', 'electron_production:16', ...BASE), hydrogenDesign(5, 5, 2)); g.energy = 1e38; return g; } },
  depth10: { text: '10단계로 채운 판 (생산량 Lv.40)', make: () => { const g = stacked(10, 5, levelsFor('warp_10', 'warp_interior', 'assembly_ratio_2', 'recipe_iron', 'recipe_nitrogen', `quark_production:${END_LEVEL}`, `electron_production:${END_LEVEL}`, ...BASE), hydrogenDesign(5, 5, 2)); g.energy = 1e57; return g; } },
  elements: { text: '원소 17종을 모두 만드는 판', make: elementBoard },
  star: { text: '항성 조립기에 붓는 중 (37%)', make: () => starBoard(STAR_GOAL * 0.372) },
  ending: {
    text: '태양 완성 10초 전', make: () => {
      const g = starBoard(0);
      g.rt[98]!.star = STAR_GOAL - g.last.cellFx[98]!.star * 10;
      // 10초 유입이 반올림에 묻히지 않게 확인한다
      if (!(g.rt[98]!.star < STAR_GOAL)) throw new Error('엔딩 시나리오 수치 오류');
      return g;
    },
  },
  gallery: { text: '모든 장치와 상태 모음', make: gallery },
};
export const SCENARIOS: Record<string, { text: string; make: () => Game }> = {
  ...Object.fromEntries(Object.entries(LIST).map(([k, v]) => [k, { ...v, make: () => known(v.make()) }])),
  discovery: { text: '원소 사다리 판, 탄소부터 첫 발견 카드', make: discoveryBoard },
};
