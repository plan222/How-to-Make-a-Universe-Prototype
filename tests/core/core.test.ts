import { readFileSync, readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { analyze, evaluate, type Env } from '../../src/core/analysis';
import { BASE_STATS, ELEMENTS, type Stats } from '../../src/core/data';
import { RESULT, expandDesign, intern, links, price, supplyId, type Device } from '../../src/core/design';
import { fmt } from '../../src/core/format';
import { buyNode, dragItem, makeGame, newGame, nodeState, startMaking, tick, type Game } from '../../src/core/game';
import * as E from '../../src/core/edit';
import { deserialize, serialize } from '../../src/core/save';
import { share } from '../../src/core/solver';
import { NODES, computeStats, validateTree, type TreeData } from '../../src/core/tree';
import { Builder, SCENARIOS, hydrogenDesign, levelsFor, stack } from '../../src/app/scenarios';

const env = (s: Partial<Stats> = {}): Env => ({ ...BASE_STATS, voidFull: false, ...s });
const warp = (b: Builder | ReturnType<typeof hydrogenDesign>): Device => ({ kind: 'warp', rot: 0, design: b instanceof Builder ? b.design() : b });
const run = (g: Game, sec: number, dt = 0.05) => { for (let t = 0; t < sec - 1e-9; t += dt) tick(g, dt); };
const close = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 6);

describe('구조', () => {
  it('core 는 화면 코드를 import 하지 않는다', () => {
    for (const f of readdirSync('src/core')) {
      const s = readFileSync(`src/core/${f}`, 'utf8');
      expect(s, f).not.toMatch(/from '(preact|\.\.\/(ui|render|app))/);
      expect(s, f).not.toMatch(/Date\.now|Math\.random|performance\.now|document\.|window\./);
    }
  });
  it('트리 데이터 검증이 잘못을 잡는다', () => {
    expect(NODES).toHaveLength(43);
    const bad = structuredClone({ nodes: NODES, resources: [], stats: [] }) as TreeData;
    bad.nodes[1].requires.all[0].node = 'nope';
    bad.nodes[2].cost[0].values.push(1);
    bad.nodes[3].cost[0].resource = 'gold';
    expect(validateTree(bad)).toHaveLength(3);
  });
  it('업그레이드 수치', () => {
    const s = computeStats({ output_queue: 3, carry_speed: 2, void_io_speed: 4, void_capacity: 3, assembly_ratio_1: 1, assembly_ratio_2: 1, warp_interior: 2, quark_production: 30 });
    expect(s).toMatchObject({ output_queue: 20, carry_rate: 4, void_io_speed: 32, void_capacity: 1e6, assembly_ratio: 4, warp_interior_size: 5 });
    close(s.quark_production, 1e30);
  });
});

describe('숫자 표기', () => {
  it.each([[12800, 'sci', '12,800'], [1e57, 'sci', '1.00e57'], [6.8e18, 'sci', '6.80e18'], [1.2e20, 'eng', '120e18'], [12.3e54, 'eng', '12.3e54'],
    [1e57, 'kor', '10아승기'], [6.8e18, 'kor', '680경'], [0.5, 'sci', '0.5'], [999999, 'kor', '999,999']] as const)('%d %s', (x, n, s) => expect(fmt(x, n)).toBe(s));
});

describe('흐름', () => {
  it('나누기: 막힌 몫은 나머지로', () => {
    expect(share(9, [1, 10, 10])).toEqual([1, 4, 4]);
    expect(share(3, [10, 10, 10])).toEqual([1, 1, 1]);
    expect(share(30, [1, 2, 3])).toEqual([1, 2, 3]);
  });
  it('수소 한 줄은 360 E, 초당 수소 1 · 6 E', () => {
    const d = hydrogenDesign(3, 1), a = analyze(d, env());
    close(a.modes[0].out, 1); close(a.modes[0].fx.energy, 6);
    expect(price(warp(d))).toBe(360 + 100);
  });
  it.each([1, 1e10, 1e30])('배율 %d 에서도 같은 비율', (m) => {
    const a = analyze(hydrogenDesign(5, 5, 2), env({ quark_production: m, electron_production: m, assembly_ratio: 4 }));
    close(a.modes[0].out, 5 * m); close(a.modes[0].fx.energy, 30 * m);
  });
  it('PRD 6.9 예시 1: 업쿼크 하나면 1/2, 다운쿼크 생성기는 절반만 일한다', () => {
    const b = new Builder(5, 1);
    b.add({ kind: 'assembler', recipe: 'proton' }, 12);
    b.add({ kind: 'gen_up', rot: 1 }, 7);
    b.add({ kind: 'gen_down' }, 15);
    b.wire([15], 12, 2); b.wire([12], RESULT, 0);
    const a = analyze(b.design(), env());
    expect(a.outRes).toBe('proton'); close(a.modes[0].out, 0.5); close(a.grid.cells[15]!.act, 0.5);
  });
  it('PRD 6.9 예시 2: 공급 전자, 수소 1/3 은 공허주머니로', () => {
    const p = new Builder(5, 1);
    p.wire([p.asm('proton', p.many('gen_up', 2), p.many('gen_down', 1))], RESULT, 0);
    const b = new Builder(5, 2);
    b.supply = [null, null, 'electron'];
    for (const i of [7, 12, 17]) b.add({ kind: 'assembler', recipe: 'hydrogen' }, i);
    for (const i of [6, 11, 16]) b.add(warp(p), i);
    b.add({ kind: 'void_in' }, 24);
    for (const i of [7, 12, 17]) b.wire([supplyId(2)], i, 0);
    b.wire([7, 12], RESULT, 0); b.wire([17], 24);
    const a = analyze(b.design(), env());
    expect(a.modes).toHaveLength(1);
    expect(a.modes[0].needs).toEqual([{ port: 2, res: 'electron', rate: expect.closeTo(3, 6) }]);
    close(a.modes[0].out, 2); close(a.modes[0].fx.voidIn.hydrogen!, 1);
  });
  it('한 조립기가 덜 쓰는 재료는 다른 조립기가 쓴다', () => {
    const b = new Builder(5, 1);
    const u = b.many('gen_up', 2), d1 = b.many('gen_down', 1);
    const half = b.add({ kind: 'gen_electron' }); // 전혀 안 쓰이는 장치
    const a1 = b.asm('proton', u, d1), a2 = b.asm('proton', u);
    b.wire([a1, a2], RESULT, 0);
    const a = analyze(b.design(), env());
    close(a.modes[0].out, 1);
    expect(a.grid.cells[a2]!.reason).toBe('short');
    expect(a.grid.cells[half]!.reason).toBe('noOutput');
  });
  it('한 입력에 다른 종류는 흐르지 않고, 보관함 고리에서도 멈추지 않는다', () => {
    const b = new Builder(10);
    const u = b.many('gen_up', 1), d = b.many('gen_down', 1);
    const s1 = b.add({ kind: 'storage' }, 50), s2 = b.add({ kind: 'storage' }, 70);
    b.wire([...u, ...d], s1); b.wire([s1], s2); b.wire([s2], s1);
    const r = evaluate(b.grid(), env());
    expect(r.links.filter((l) => l.bad === 'mixed')).toHaveLength(1);
    expect(r.links.filter((l) => l.bad === 'loop')).toHaveLength(1);
    close((r.cellFx[s1]!.stored.up_quark ?? 0) + r.cellFx[s2]!.stored.up_quark!, 1);
  });
  it('10단계: 1단계 산출 × 25^9, 비용도 겹침마다 재귀로', () => {
    let d = hydrogenDesign(5, 5, 2);
    for (let i = 0; i < 9; i++) d = stack(warp(d));
    const t = performance.now();
    const a = analyze(d, env({ assembly_ratio: 4 }));
    close(a.modes[0].out, 5 * 25 ** 9);
    close(a.modes[0].fx.energy, 30 * 25 ** 9);
    expect(performance.now() - t).toBeLessThan(200);
    expect(price(warp(d))).toBeGreaterThan(25 ** 9 * 1000);
  });
  it('공급을 항성으로 곧장 보내면 나머지 장치의 가동률과 엮이지 않는다', () => {
    const b = new Builder(5, 2);
    b.supply = [null, null, 'hydrogen'];
    const h = b.add(warp(hydrogenDesign(5, 4, 4)));
    const s = b.add({ kind: 'star' }, 12);
    b.wire([supplyId(2)], s, 2); b.wire([h], RESULT, 0);
    const m = new Builder(10);
    const src = m.add(warp(hydrogenDesign(5, 4, 4))), box = m.add(warp(b), 5), st = m.add({ kind: 'storage' }, 9);
    m.wire([src], box); m.wire([box], st);
    const r = evaluate(m.grid(), env());
    close(r.cellFx[box]!.star, 4); close(r.cellFx[st]!.stored.hydrogen!, 4);
  });
});

describe('손으로 만들기', () => {
  const make = (g: Game, c: number) => { expect(startMaking(g, c)).toBe(true); run(g, 1.1); };
  const proton = (g: Game) => {
    make(g, 33); make(g, 33); make(g, 53);
    for (const c of [33, 33, 53]) expect(dragItem(g, c, 0, 45)).toBe(true);
    run(g, 1.1);
  };
  it('쿼크를 끌어 첫 양성자를 만든다', () => {
    const g = newGame();
    proton(g);
    expect(g.energy).toBe(1);
    expect(g.rt[45]!.queue).toEqual(['proton']);
    expect(g.events.some((e) => e.type === 'register' && e.res === 'proton')).toBe(true);
  });
  it('대기열이 차면 멈추고, 버리면 다시 만든다. 새 게임에서 연결까지 간다', () => {
    const g = newGame();
    for (let i = 0; i < 10; i++) { proton(g); expect(dragItem(g, 45, 0, null)).toBe(true); }
    expect(buyNode(g, 'connection')).toBe(true);
    for (let i = 0; i < 5; i++) make(g, 33);
    expect(startMaking(g, 33)).toBe(false);
  });
  it('조합이 안 되는 재료로 홈이 막히지 않는다', () => {
    const g = newGame();
    for (let i = 0; i < 3; i++) make(g, 33);
    expect([0, 1, 2].map(() => dragItem(g, 33, 0, 45))).toEqual([true, true, false]);
  });
  it('이으면 낱개가 선을 타고, 자동 생성기 → 수동 조립기도 돈다', () => {
    const g = makeGame({ ...newGame(), levels: levelsFor('assembler'), energy: 1000 });
    const p = E.mainPlace();
    expect(E.connect(g, p, 33, 45)).toBeNull();
    make(g, 33); run(g, 1.5);
    expect(g.rt[45]!.slots).toEqual(['up_quark']);
    for (const [c, kind] of [[10, 'gen_up'], [30, 'gen_down']] as const) { expect(E.place(g, p, c, { kind, rot: 0 })).toBeNull(); expect(E.connect(g, p, c, 45)).toBeNull(); }
    run(g, 10);
    expect(g.rt[45]!.queue.length).toBeGreaterThanOrEqual(2);
  });
  it('막힘 방지: 시작 장치는 환불이 없고, 없으면 첫 1대가 무료', () => {
    const g = newGame(), p = E.mainPlace();
    E.remove(g, p, [33, 45]);
    expect(g.energy).toBe(0);
    expect(E.place(g, p, 0, { kind: 'manual_up', rot: 0 })).toBeNull();
    expect(E.place(g, p, 1, { kind: 'manual_up', rot: 0 })).toBe('energy');
  });
});

it('새 게임을 시나리오 없이 공간 왜곡 1단계 해금까지 플레이한다', () => {
  const g = newGame(), p = E.mainPlace(), [up, down, asm] = [33, 53, 45];
  /** 누르고, 옮기고, 넘치는 낱개는 버리는 손 */
  const hand = () => {
    for (const c of [up, down]) {
      startMaking(g, c);
      if (!g.levels.connection && g.rt[c]!.queue.length) dragItem(g, c, 0, asm);
    }
    if (g.rt[asm]!.queue.length >= 3) dragItem(g, asm, 0, null);
    tick(g, 0.1);
  };
  const until = (e: number) => { for (let i = 0; g.energy < e; i++) { if (i > 40000) throw new Error(`막혔다: ${g.energy} / ${e}`); hand(); } };
  const buy = (id: string, e: number) => { until(e); expect(buyNode(g, id), id).toBe(true); };
  const put = (i: number, d: Device) => { until(price(d)); expect(E.place(g, p, i, d)).toBeNull(); };
  buy('connection', 10);
  E.connect(g, p, up, asm); E.connect(g, p, down, asm);
  for (const [id, e] of [['manual_electron_generator', 15], ['recipe_hydrogen', 25], ['void_pouch', 80], ['auto_generators', 150], ['assembler', 250]] as const) buy(id, e);
  put(0, { kind: 'gen_up', rot: 0 }); put(1, { kind: 'gen_up', rot: 0 }); put(2, { kind: 'gen_down', rot: 0 });
  put(4, { kind: 'assembler', rot: 0, recipe: 'proton' }); put(6, { kind: 'void_in', rot: 0 });
  for (const [a, b] of [[0, 4], [1, 4], [2, 4], [4, 6]]) expect(E.connect(g, p, a, b)).toBeNull();
  buy('warp_1', 1000);
  expect(g.time / 60).toBeLessThan(90);
});

describe('판과 공허주머니', () => {
  it('자동 수소 줄이 공허주머니를 채우고, 가득 차면 멈춘다', () => {
    const g = SCENARIOS.auto.make();
    const e = g.energy;
    run(g, 10);
    close(g.energy - e, 60); close(g.void.hydrogen!, 10);
    g.void.hydrogen = 999; run(g, 20);
    expect(g.void.hydrogen).toBeLessThanOrEqual(1000.001);
    expect(g.last.fx.energy).toBeLessThan(0.5);
  });
  it('출구는 들어 있는 것보다 많이 꺼내지 않는다', () => {
    const b = new Builder(10);
    b.add({ kind: 'void_out', res: 'helium' }, 0); b.add({ kind: 'storage' }, 1);
    const g = makeGame({ main: b.grid(), void: { helium: 5 } });
    run(g, 60);
    close(g.rt[1]!.store.helium! + (g.void.helium ?? 0), 5);
    expect(g.rt[1]!.store.helium!).toBeGreaterThan(4.9);
  });
  it('철거는 전액 환불, 재료가 든 보관함은 철거할 수 없다', () => {
    const g = makeGame({ levels: levelsFor('warp_1', 'storage'), energy: 1000 }), p = E.mainPlace();
    E.place(g, p, 0, { kind: 'storage', rot: 0 }); E.place(g, p, 1, warp(hydrogenDesign(3, 1)));
    expect(g.energy).toBe(1000 - 100 - 460);
    g.rt[0]!.store.helium = 3;
    expect(E.remove(g, p, [0, 1])).toBe('stored');
    expect(g.energy).toBe(900);
    g.rt[0]!.store = {};
    expect(E.remove(g, p, [0])).toBeNull();
    expect(g.energy).toBe(1000);
  });
  it('원소 비용은 공허주머니와 모든 보관함에서 빠진다', () => {
    const b = new Builder(10);
    b.add({ kind: 'storage' }); b.add({ kind: 'storage' }, 5);
    const g = makeGame({ main: b.grid(), levels: levelsFor('recipe_helium'), energy: 2e8, void: { helium: 94000 } });
    g.rt[0]!.store.helium = 1e5;
    expect(nodeState(g, 'quark_production')).toBe('poor');
    g.rt[5]!.store.helium = 1.5e5;
    expect(buyNode(g, 'quark_production')).toBe(true);
    expect(g.void.helium ?? 0).toBe(0);
    expect(g.rt[0]!.store.helium ?? 0).toBe(0);
    close(g.rt[5]!.store.helium!, 50000);
  });
  it('17종 원소를 모두 배선으로 만든다', () => {
    const g = SCENARIOS.elements.make();
    run(g, 1);
    for (const r of ELEMENTS) expect(g.last.fx.made[r] ?? 0, r).toBeGreaterThan(0);
    for (const r of ELEMENTS) expect(g.rt.some((x) => (x?.store[r] ?? 0) > 0), `${r} 저장`).toBe(true);
  });
});

describe('공간 왜곡 장치와 청사진', () => {
  const setup = () => {
    const g = makeGame({ levels: levelsFor('warp_2', 'storage'), energy: 1e5 });
    return { g, main: E.mainPlace(), open: (...path: number[]): E.Place => ({ root: 'main', path, dirty: path.map(() => false) }) };
  };
  it('안에 놓으면 바로 내고 빼면 바로 돌려받는다. 단계와 수동 장치 제한', () => {
    const { g, main, open } = setup();
    E.place(g, main, 0, E.blankWarp(g, 1));
    const p = open(0);
    expect(E.place(g, p, 0, { kind: 'gen_up', rot: 0 })).toBeNull();
    expect(g.energy).toBe(1e5 - 100 - 50);
    expect(E.place(g, p, 1, { kind: 'manual_up', rot: 0 })).toBe('tier');
    expect(E.place(g, p, 1, E.blankWarp(g, 1))).toBe('tier');
    E.remove(g, p, [0]); E.remove(g, main, [0]);
    expect(g.energy).toBe(1e5);
  });
  it('고치면 청사진이 바뀌고, 다른 장치는 구버전 → 전부 교체 뒤 합계가 맞는다', () => {
    const { g, main, open } = setup();
    E.place(g, main, 0, warp(hydrogenDesign(3, 1)));
    const bp = E.saveBlueprint(g, open(0), '수소');
    for (const i of [1, 2]) E.place(g, main, i, E.bpDevice(bp));
    // 이 청사진을 품은 2단계
    E.place(g, main, 3, E.blankWarp(g, 2));
    E.place(g, open(3), 0, E.bpDevice(bp));
    const outer = E.saveBlueprint(g, open(3), '겹침');
    const p = open(0);
    E.place(g, p, 8, { kind: 'gen_up', rot: 0 });
    expect(E.isOutdated(g, g.main.cells[1]!)).toBe(false);
    expect(E.commit(g, p)).toEqual([bp.id]);
    expect([0, 1, 2, 3].map((i) => E.isOutdated(g, g.main.cells[i]!))).toEqual([false, true, true, true]);
    expect(outer.design.cells[0]!.design).toBe(bp.design);
    expect(E.countPlaced(g, bp.id)).toEqual({ total: 4, old: 3 });
    expect(E.upgradeCost(g, E.allCells(g), bp.id)).toBe(150);
    expect(E.upgrade(g, E.allCells(g))).toBeNull();
    expect(E.allCells(g).some((i) => g.main.cells[i] && E.isOutdated(g, g.main.cells[i]!))).toBe(false);
    expect(g.energy + g.main.cells.reduce((s, c) => s + (c ? price(c) : 0), 0)).toBe(1e5);
  });
  it('바꿨다가 되돌리면 구버전이 생기지 않고, 분리하면 청사진에 영향이 없다', () => {
    const { g, main, open } = setup();
    E.place(g, main, 0, warp(hydrogenDesign(3, 1)));
    const bp = E.saveBlueprint(g, open(0), '수소');
    E.place(g, main, 1, E.bpDevice(bp));
    const p = open(0);
    E.place(g, p, 8, { kind: 'gen_up', rot: 0 }); E.remove(g, p, [8]);
    expect(E.commit(g, p)).toEqual([]);
    const q = open(1);
    E.detach(g, q); E.place(g, q, 8, { kind: 'gen_up', rot: 0 }); E.commit(g, q);
    expect(bp.design).toBe(g.main.cells[0]!.design);
    expect(E.isOutdated(g, g.main.cells[1]!)).toBe(false);
  });
  it('안쪽 청사진을 고쳐도 바깥 청사진이 옛 설계로 덮이지 않는다', () => {
    const { g, main, open } = setup();
    E.place(g, main, 0, warp(hydrogenDesign(3, 1)));
    const a = E.saveBlueprint(g, open(0), 'A');
    E.place(g, main, 1, E.blankWarp(g, 2));
    for (const i of [0, 1]) E.place(g, open(1), i, E.bpDevice(a));
    const b = E.saveBlueprint(g, open(1), 'B');
    const p = open(1, 0);
    E.place(g, p, 8, { kind: 'gen_up', rot: 0 });
    E.commit(g, p);
    expect(b.design.cells[0]!.design).toBe(a.design);
    expect(b.design.cells[1]!.design).toBe(a.design);
    expect(E.isOutdated(g, g.main.cells[1]!)).toBe(true);
  });
  it('판에 없는 청사진은 공짜로 고친다', () => {
    const { g } = setup();
    g.blueprints.push({ id: 1, name: 'x', design: hydrogenDesign(3, 1) });
    const p: E.Place = { root: { bp: 1, draft: g.blueprints[0].design }, path: [], dirty: [false] };
    E.place(g, p, 8, { kind: 'gen_up', rot: 0 });
    E.commit(g, p);
    expect(g.energy).toBe(1e5);
    expect(g.blueprints[0].design.cells[8]?.kind).toBe('gen_up');
  });
  it('내부 확장: 두 번이면 가운데, 테두리와 맞닿은 연결이 남고 산출이 같다', () => {
    const b = new Builder(3, 1);
    b.supply = ['electron', null, null];
    b.add({ kind: 'assembler', recipe: 'hydrogen', rot: 0 }, 1); // 위 공급과 맞닿는다
    b.add({ kind: 'void_out', res: 'proton' }, 0);
    b.add({ kind: 'storage' }, 5); // 오른쪽 결과와 맞닿는다
    b.wire([1], 5);
    const d = b.design();
    const before = analyze(d, env()), after = analyze(expandDesign(d, 5), env());
    expect(expandDesign(d, 5).cells[7]?.kind).toBe('assembler');
    expect(links(expandDesign(d, 5))).toHaveLength(links(d).length);
    close(after.modes[0].out, before.modes[0].out);
    expect(intern({ ...d })).toBe(d);
  });
  it('복사 · 붙여넣기는 안쪽 선까지 옮기고 값을 낸다', () => {
    const g = SCENARIOS.auto.make(), p = E.mainPlace();
    const clip = E.copy(g.main, [0, 1, 2, 3, 4, 5, 6])!;
    expect(E.paste(g, p, clip, 0, 5)).toBeNull();
    expect(g.energy).toBe(600 - 460);
    close(g.last.fx.energy, 12);
    expect(E.paste(g, p, clip, 0, 7)).toBe('energy');
    expect(E.paste(g, p, clip, 5, 8)).toBe('occupied');
  });
});

describe('저장과 시나리오', () => {
  it.each(Object.keys(SCENARIOS))('%s: 저장했다 읽어도 같다', (k) => {
    const g = SCENARIOS[k].make();
    run(g, 0.5);
    const text = serialize(g), h = deserialize(text);
    expect(isDeepStrictEqual(JSON.parse(serialize(h)), JSON.parse(text))).toBe(true);
    expect(text.length).toBeLessThan(200_000);
    tick(g, 0.05); tick(h, 0.05);
    expect(h.energy).toBe(g.energy);
  });
  it('10단계 판도 한 틱이 가볍다', () => {
    const g = SCENARIOS.depth10.make();
    const t = performance.now();
    run(g, 5);
    expect((performance.now() - t) / 100).toBeLessThan(8);
    close(g.last.fx.made.hydrogen!, 60 * 5 * 25 ** 9 * 1e30);
  });
  it('ending: 태양이 완성된다', () => {
    const g = SCENARIOS.ending.make();
    run(g, 12);
    expect(g.endedAt).not.toBeNull();
  });
  it('망가진 저장은 예외', () => {
    expect(() => deserialize('{}')).toThrow();
    expect(() => deserialize('{"version":1}')).toThrow();
  });
});
