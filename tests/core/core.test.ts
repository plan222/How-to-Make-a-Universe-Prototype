import { readFileSync, readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { analyze, evaluate, type Env } from '../../src/core/analysis';
import { BASE_STATS, ELEMENTS, MADE, chainEnergy, energyOf, type Stats } from '../../src/core/data';
import { DISCOVERIES, discoveryLines, recipeLine } from '../../src/core/discoveries';
import { RESULT, expandDesign, intern, links, price, supplyId, type Device } from '../../src/core/design';
import { fmt } from '../../src/core/format';
import { autoTap, boost, buyNode, makeTime, pending, dropLoose, emptyStore, makeGame, newGame, nodeState, startMaking, storeTotal, tick, type Game } from '../../src/core/game';
import * as E from '../../src/core/edit';
import { deserialize, serialize } from '../../src/core/save';
import { share } from '../../src/core/solver';
import { NODE, NODES, computeStats, validateTree, type TreeData } from '../../src/core/tree';
import { route } from '../../src/ui/scene';
import { guide } from '../../src/ui/guide';
import type { Store } from '../../src/app/store';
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
  it('도감: 쿼크부터 모두 생기는 에너지', () => {
    expect(chainEnergy('up_quark')).toBe(0);
    expect(chainEnergy('proton')).toBe(1);
    expect(chainEnergy('hydrogen')).toBe(6);
    expect(chainEnergy('helium')).toBe(44);
  });
  it('트리 데이터 검증이 잘못을 잡는다', () => {
    expect(NODES).toHaveLength(67);
    const bad = structuredClone({ nodes: NODES, resources: [], stats: [] }) as TreeData;
    bad.nodes[1].requires.all[0].node = 'nope';
    bad.nodes[2].cost[0].values.push(1);
    bad.nodes[3].cost[0].resource = 'gold';
    expect(validateTree(bad)).toHaveLength(3);
  });
  it('업그레이드 수치', () => {
    const s = computeStats({ click_boost: 1, quark_queue: 4, quark_queue_v2: 2, quark_production_v1: 5, void_io_speed: 4, void_capacity: 3, assembly_ratio_1: 1, assembly_ratio_2: 1, warp_interior: 2, quark_production: 30 });
    expect(s).toMatchObject({ output_queue: 20, click_boost: 0.1, make_queue: 15, manual_quark_time: 0.5, carry_rate: 1, void_io_speed: 32, void_capacity: 1e6, assembly_ratio: 4, warp_interior_size: 5 });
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

describe('초반 시나리오 (PRD 10.1)', () => {
  const ASM = 45, p = E.mainPlace();
  const feed = (g: Game, res: string) => { const l = g.loose.find((x) => x.res === res)!; return dropLoose(g, l, 5.5, 4.5); };
  const make = (g: Game, ...q: string[]) => { for (const r of q) expect(feed(g, r)).toBe(true); run(g, 1.2); };
  const P = ['up_quark', 'up_quark', 'down_quark'], N = ['up_quark', 'down_quark', 'down_quark'];
  const left = (g: Game) => ['up_quark', 'down_quark'].map((r) => g.loose.filter((l) => l.res === r).length);
  const five = () => { const g = newGame(); make(g, ...P); make(g, ...N); for (let i = 0; i < 3; i++) make(g, ...P); return g; };
  const ready = () => {
    const g = five();
    expect(buyNode(g, 'manual_quark_generator')).toBe(true);
    E.place(g, p, 33, { kind: 'manual_up', rot: 0 }); E.place(g, p, 53, { kind: 'manual_down', rot: 0 });
    return g;
  };
  it('양성자 → 중성자 → 자유 조립으로 5 E. 첫 해금은 하나뿐이고, 사면 남은 쿼크가 사라진다', () => {
    const g = newGame();
    expect(left(g)).toEqual([2, 1]);
    expect(NODES.filter((n) => nodeState(g, n.id) !== 'locked').map((n) => n.id)).toEqual(['manual_quark_generator']);
    expect(E.place(g, p, 0, { kind: 'manual_up', rot: 0 })).toBe('locked');
    make(g, ...P);
    expect([g.rt[ASM]!.queue, left(g)]).toEqual([['proton'], [1, 2]]);
    make(g, ...N);
    expect([g.rt[ASM]!.queue, left(g)]).toEqual([['proton', 'neutron'], [6, 6]]);
    for (let i = 0; i < 3; i++) make(g, ...P);
    expect([g.energy, left(g)]).toEqual([5, [0, 3]]);
    expect(buyNode(g, 'manual_quark_generator')).toBe(true);
    run(g, 1);
    expect(g.loose).toHaveLength(0);
  });
  it('마지막 묶음은 어떤 순서로 넣어도 5 E 에 닿는다', () => {
    for (let seed = 0; seed < 64; seed++) {
      const g = newGame();
      make(g, ...P); make(g, ...N);
      for (let i = 0; i < 40; i++) {
        const first = (seed >> i % 6) & 1 ? 'up_quark' : 'down_quark', other = first === 'up_quark' ? 'down_quark' : 'up_quark';
        for (const r of [first, other]) if (g.loose.some((l) => l.res === r) && feed(g, r)) break;
        run(g, 0.4);
      }
      expect(g.energy, `순서 ${seed}`).toBeGreaterThanOrEqual(5);
    }
  });
  it('떠다니는 쿼크는 판을 벗어나거나 장치 안에 들어가지 않는다', () => {
    const g = newGame();
    for (let i = 0; i < 4000; i++) {
      tick(g, 0.05);
      for (const l of g.loose) { expect(l.x > 0 && l.y > 0 && l.x < 10 && l.y < 10).toBe(true); expect(Math.floor(l.y) * 10 + Math.floor(l.x)).not.toBe(ASM); }
    }
  });
  it('한 번 놓아 본 장치는 철거해도 다시 놓으라는 안내가 나오지 않는다. 저장해도 기억한다', () => {
    const g = ready(), at = (h: Game) => guide({ game: h, open: null, tier: 0, screen: null, placing: null, mode: null, sel: [] } as unknown as Store);
    expect(g.built).toEqual(expect.arrayContaining(['manual_assembler', 'manual_up', 'manual_down']));
    expect(at(g)?.text).not.toContain('판에 놓기');
    g.levels.click_boost = 1; g.levels.quark_queue = 1; g.levels.basic_storage = 1;
    expect(E.remove(g, p, [33])).toBeNull();
    for (const h of [g, deserialize(serialize(g))]) {
      expect(h.built).toContain('manual_up');
      expect(at(h)?.text ?? '').not.toContain('판에 놓기');
    }
    // 처음이면 나온다
    const n = five(); buyNode(n, 'manual_quark_generator');
    expect(at(n)?.text).toContain('업쿼크 수동 생성기를 골라 판에 놓기');
  });
  it('생성기는 종류마다 첫 1대 무료, 그 뒤 20 E. 연결은 공짜. 철거는 안 되고 옮길 수는 있다', () => {
    const g = ready();
    expect(g.energy).toBe(0);
    expect(E.place(g, p, 0, { kind: 'manual_up', rot: 0 })).toBe('energy');
    g.energy = 20;
    expect(E.place(g, p, 0, { kind: 'manual_up', rot: 0 })).toBeNull();
    expect(g.energy).toBe(0);
    expect(E.connect(g, p, 33, ASM)).toBeNull();
    expect(E.remove(g, p, [ASM])).toBe('locked');
    expect(E.move(g, p, ASM, 47)).toBeNull();
    expect(g.main.cells[47]?.kind).toBe('manual_assembler');
    expect(g.rt[47]!.queue).toHaveLength(5);
    expect(g.main.wires[0]).toMatchObject({ from: 33, to: 47 });
    expect(E.move(g, p, 47, 33)).toBe('occupied');
  });
  it('전자 수동 생성기도 첫 1대 무료', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), energy: 100 });
    expect(E.place(g, p, 70, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(g.energy).toBe(100);
    expect(E.place(g, p, 71, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(g.energy).toBe(80);
  });
  it('기초 보관함은 양성자 · 중성자 10개로 산다. 첫 1대는 무료이고 생성기 · 조립기에서 받는다', () => {
    const g = ready();
    for (let i = 0; i < 12; i++) { startMaking(g, 33); startMaking(g, 53); run(g, 1.1); }
    expect(nodeState(g, 'basic_storage')).toBe('poor'); // 쿼크는 세지 않는다
    g.rt[ASM]!.queue.push('neutron', 'neutron', 'neutron', 'proton', 'proton', 'proton');
    g.rt[33]!.queue = []; g.rt[53]!.queue = [];
    expect(buyNode(g, 'basic_storage')).toBe(true);
    expect(g.rt[ASM]!.queue).toHaveLength(1);
    expect(g.energy).toBe(0);
    g.rt[ASM]!.queue = Array(5).fill('proton');
    expect(E.place(g, p, 48, { kind: 'manual_storage', rot: 0 })).toBeNull();
    for (const f of [33, 53, ASM]) expect(E.connect(g, p, f, 48)).toBeNull();
    startMaking(g, 33); startMaking(g, 53); run(g, 10);
    expect(g.rt[48]!.store).toEqual({ up_quark: 1, down_quark: 1, proton: 5 });
    // 보관함에서 조립기로 되돌려 쓸 수도 있다
    g.rt[48]!.store = { up_quark: 2, down_quark: 1 };
    // 선 하나는 한 종류만 나르니 입력마다 따로 잇는다
    expect(E.connect(g, p, 48, ASM)).toBeNull();
    run(g, 6);
    expect([g.energy, g.rt[48]!.store]).toEqual([0, { down_quark: 1 }]);
    expect(E.connect(g, p, 48, ASM)).toBeNull();
    run(g, 6);
    expect(g.energy).toBe(1);
    expect(new Set(g.main.wires.filter((w) => w.from === 48).map((w) => w.port)).size).toBe(2);
    E.disconnect(g, p, g.main.wires.find((w) => w.from === 48)!);
    expect(g.main.wires.filter((w) => w.from === 48)).toHaveLength(1);
    expect(Object.keys(g.rt[ASM]!.lock)).toHaveLength(1);
  });
  /** 왼쪽에 업 2 · 다운 2, 한 칸 건너 조립기 */
  const column = () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue'), energy: 1000 });
    g.main = { ...g.main, wires: [] };
    E.remove(g, p, [33, 53]);
    [23, 33, 43, 53].forEach((c, i) => E.place(g, p, c, { kind: i < 2 ? 'manual_up' : 'manual_down', rot: 0 }));
    E.move(g, p, ASM, 35);
    return g;
  };
  const portsOf = (g: Game) => Object.fromEntries(g.main.wires.map((w) => [w.from, w.port]));
  it('입력 하나는 먼저 이은 종류가 차지한다', () => {
    const g = column();
    for (const c of [33, 23, 43, 53]) expect(E.connect(g, p, c, 35, 2)).toBeNull(); // 모두 왼쪽 입력을 겨눈다
    const w = portsOf(g);
    expect([w[33], w[23]]).toEqual([2, 2]);
    expect(w[43]).toBe(w[53]);
    expect(w[43]).not.toBe(2);
    // 세 입력이 다 차면 다른 종류는 이을 수 없다
    const h = column();
    h.main = { ...h.main, wires: [0, 1, 2].map((port) => ({ from: [23, 33, 43][port], to: 35, port })) };
    h.levels = levelsFor('recipe_hydrogen'); E.place(h, p, 63, { kind: 'manual_electron', rot: 0 });
    expect(E.connect(h, p, 63, 35)).toContain('같은 종류만');
  });
  it('한 입력에 섞어 이어 둔 저장은 선을 나눠 연다', () => {
    const g = column();
    g.main = { ...g.main, wires: [[23, 0], [33, 1], [43, 2], [53, 0]].map(([from, port]) => ({ from, to: 35, port })) };
    expect(portsOf(deserialize(serialize(g)))).toEqual({ 23: 0, 33: 1, 43: 2, 53: 2 });
  });
  it('핵자 조립기는 종류마다 6개까지 더 받아 두고, 조립 칸이 비면 올린다', () => {
    const g = column();
    for (const c of [33, 43]) { E.connect(g, p, c, 35); g.rt[c]!.queue = Array(12).fill(c === 33 ? 'up_quark' : 'down_quark'); }
    g.rt[43]!.queue = [];
    run(g, 15);
    expect([g.rt[35]!.slots.length, g.rt[35]!.stock.length, g.rt[33]!.queue.length]).toEqual([2, 6, 4]);
    g.rt[43]!.queue = Array(4).fill('down_quark'); // 업쿼크가 가득해도 다운쿼크 자리는 따로 있다
    run(g, 12);
    expect(g.energy - 1000 + 40).toBe(4);
    expect(deserialize(serialize(g)).rt[35]!.stock).toEqual(g.rt[35]!.stock);
  });
  it('한 칸에는 20개까지. 모두 가득 차도 핵자가 10개 넘으니 막히지 않는다', () => {
    const g = ready();
    E.connect(g, p, 33, ASM); E.connect(g, p, 53, ASM);
    for (let i = 0; i < 4000; i++) { startMaking(g, 33); startMaking(g, 53); tick(g, 0.1); }
    expect([33, 53, ASM].map((c) => g.rt[c]!.queue.length)).toEqual([20, 20, 20]);
    expect(startMaking(g, 33)).toBe(false);
    expect(nodeState(g, 'basic_storage')).toBe('ready');
  });
  it('클릭 강화: 1레벨은 0.1초씩, 0.1초에 한 번만', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage') });
    startMaking(g, 33);
    expect(boost(g, 33)).toBe(false);
    g.energy = 10; buyNode(g, 'click_boost');
    expect([boost(g, 33), boost(g, 33)]).toEqual([true, false]);
    expect(g.rt[33]!.making).toBeCloseTo(0.1);
    tick(g, 0.1);
    expect(boost(g, 33)).toBe(true);
    expect(g.rt[33]!.making).toBeCloseTo(0.3);
    g.clickWait = 0;
    expect(boost(g, 45)).toBe(false);
  });
  it('생산 대기: 생성기는 예약 수, 핵자 조립기는 만드는 중 + 지금 재료로 더 만들 수 있는 수', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue:2') });
    g.main = { ...g.main, wires: [] };
    expect(pending(g, 33)).toMatchObject({ progress: -1, wait: 0, full: false });
    startMaking(g, 33);
    expect(pending(g, 33)).toMatchObject({ progress: 0, wait: 2, full: true });
    run(g, 1.05);
    expect(pending(g, 33)).toMatchObject({ wait: 1, full: false });
    expect(pending(g, 33)!.progress).toBeGreaterThan(0);
    const a = g.rt[ASM]!;
    a.slots = ['up_quark', 'up_quark']; a.stock = ['down_quark', 'up_quark', 'down_quark', 'down_quark', 'up_quark'];
    expect(pending(g, ASM)!.wait).toBe(2);
    expect(pending(g, 0)).toBeNull();
  });
  it('쿼크 대기열 증가: 한 번 눌러 2개를 만든다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue:1') });
    g.main = { ...g.main, wires: [] };
    startMaking(g, 33); run(g, 3);
    expect(g.rt[33]!.queue).toHaveLength(2);
  });
  it('수동 쿼크 생성 속도: 업 · 다운쿼크 생성기만 빨라진다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_production_v1') });
    expect(makeTime(g, 'manual_up')).toBeCloseTo(0.5);
    expect(makeTime(g, 'manual_electron')).toBe(1);
    expect(makeTime(g, 'manual_assembler')).toBe(1);
    g.main = { ...g.main, wires: [] };
    startMaking(g, 33); run(g, 2.1);
    expect(g.rt[33]!.queue.length).toBe(4);
  });
  it('자동 생성기 → 핵자 조립기 → 기초 보관함', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('assembler'), energy: 1000 });
    for (const [c, kind] of [[10, 'gen_up'], [30, 'gen_down']] as const) { expect(E.place(g, p, c, { kind, rot: 0 })).toBeNull(); expect(E.connect(g, p, c, ASM)).toBeNull(); }
    E.place(g, p, 20, { kind: 'gen_up', rot: 0 }); E.place(g, p, 48, { kind: 'manual_storage', rot: 0 });
    E.connect(g, p, ASM, 48); E.connect(g, p, 20, 48);
    run(g, 60);
    const total = Object.values(g.rt[48]!.store).reduce((a, x) => a + x, 0);
    expect(g.rt[48]!.store.up_quark).toBeGreaterThan(10);
    expect((g.rt[48]!.store.proton ?? 0) + (g.rt[48]!.store.neutron ?? 0)).toBeGreaterThan(5);
    expect(total).toBeLessThanOrEqual(1000.001);
  });
  it('클릭 강화는 0.1초에서 5레벨에 0.5초', () => {
    expect(computeStats({ click_boost: 1 }).click_boost).toBeCloseTo(0.1);
    expect(computeStats({ click_boost: 5 }).click_boost).toBeCloseTo(0.5);
  });
  it('에너지 증가: 생산물마다 따로, 레벨당 +100% 최대 ×5', () => {
    const s = computeStats({ energy_nucleon: 4, energy_hydrogen: 1 });
    expect(energyOf(s, 'proton')).toBe(5);
    expect(energyOf(s, 'neutron')).toBe(5);
    expect(energyOf(s, 'helium')).toBe(40);
    expect(energyOf(s, 'hydrogen')).toBe(10);
    expect(chainEnergy('hydrogen', s)).toBe(15);
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('energy_nucleon:4') });
    g.rt[ASM]!.slots = ['up_quark', 'up_quark', 'down_quark'];
    const e = g.energy;
    run(g, 1.1);
    expect(g.energy - e).toBeCloseTo(5);
    const a = makeGame(SCENARIOS.auto.make()), b = makeGame({ ...SCENARIOS.auto.make(), levels: { ...SCENARIOS.auto.make().levels, energy_hydrogen: 2 } });
    expect(b.last.fx.energy).toBeGreaterThan(a.last.fx.energy);
  });
  it('자동 장치 클릭 가속: 누르면 몇 초 동안 생산량이 배율만큼', () => {
    const make = (lv: string[]) => {
      const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('assembler', ...lv), energy: 1000 });
      E.place(g, p, 20, { kind: 'gen_up', rot: 0 }); E.place(g, p, 48, { kind: 'manual_storage', rot: 0 });
      E.connect(g, p, 20, 48);
      run(g, 1);
      g.clickWait = 0;
      return g;
    };
    const got = (g: Game, sec: number) => { const b = g.rt[48]!.store.up_quark ?? 0; run(g, sec); return (g.rt[48]!.store.up_quark ?? 0) - b; };
    expect(boost(make([]), 20)).toBe(false); // 클릭 강화만으로는 자동 장치가 빨라지지 않는다
    const g = make(['auto_click:1']);
    expect(boost(g, 20)).toBe(true);
    expect(boost(g, 20)).toBe(false); // 0.1초 쿨타임
    expect(got(g, 5)).toBeCloseTo(10, 0); // 5초 동안 2배
    expect(got(g, 2)).toBeCloseTo(2, 0);
    g.clickWait = 0;
    expect(boost(g, 48)).toBe(false); // 받기만 하는 장치는 아니다
    const h = make(['auto_click:12', 'auto_click_mult:8']);
    expect([h.stats.auto_click, h.stats.auto_click_mult]).toEqual([60, 10]);
    boost(h, 20);
    expect(got(h, 10)).toBeCloseTo(100, 0);
  });
  it('생성기만 가속해도 늘어난 재료만큼 조립기가 더 만든다. 재료가 그대로면 조립기 가속은 소용없다', () => {
    const energy = (cells: number[]) => {
      const g = SCENARIOS.auto.make();
      for (let t = 0; t < 40; t++) { for (const c of cells) g.rt[c]!.surge = 5; tick(g, 0.05); }
      return g.last.fx.energy;
    };
    close(energy([]), 6);
    close(energy([0, 1, 2, 3]), 12); // 생성기 넷 → 양성자 · 수소 조립기 모두 2배
    close(energy([0, 1, 2]), 6); // 전자가 그대로라 수소는 늘지 않는다
    close(energy([4, 5]), 6);
  });
  it('클릭 자동화: 올려 둔 칸을 0.1초마다 저절로 누른다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('click_boost:1'), energy: 0 });
    g.main = { ...g.main, wires: [] };
    expect(autoTap(g, 33)).toBe(false); // 노드가 없으면 아무 일도 없다
    expect(g.rt[33]!.making).toBe(-1);
    const h = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('click_boost_auto') });
    h.main = { ...h.main, wires: [] };
    expect([autoTap(h, 33), autoTap(h, 33)]).toEqual([true, false]); // 누른 것처럼 만들기 시작, 간격 제한
    for (let i = 0; i < 15; i++) { tick(h, 0.1); autoTap(h, 33); }
    // 1.5초 동안 한 번 누르면 1개, 자동화는 계속 다시 만들고 0.1초씩 당겨 더 많이
    expect(h.rt[33]!.queue.length).toBeGreaterThanOrEqual(2);
    // 자동 장치는 따로 사야 한다
    const a = makeGame({ ...SCENARIOS.auto.make(), levels: levelsFor('assembler', 'auto_click', 'click_boost_auto') });
    const gen = a.main.cells.findIndex((c) => c?.kind === 'gen_up');
    expect(autoTap(a, gen)).toBe(false);
    const b = makeGame({ ...SCENARIOS.auto.make(), levels: levelsFor('assembler', 'auto_click_auto') });
    expect(autoTap(b, gen)).toBe(true);
    expect(b.events.filter((e) => e.type === 'surge')).toHaveLength(1);
    tick(b, 0.1); b.events.length = 0;
    expect(autoTap(b, gen)).toBe(true);
    expect(b.events.filter((e) => e.type === 'surge')).toHaveLength(0); // 이어 누르면 알림은 처음 한 번
    expect(b.rt[gen]!.surge).toBe(b.stats.auto_click);
  });
  it('양성자 · 중성자 에너지 노드는 하나다. 예전 저장은 높은 쪽 레벨로 옮긴다', () => {
    expect(NODE.energy_nucleon.cost[0].values).toEqual([10, 50, 200, 800]);
    const s = computeStats({ energy_nucleon: 2 });
    expect([energyOf(s, 'proton'), energyOf(s, 'neutron')]).toEqual([3, 3]);
    const o = JSON.parse(serialize(SCENARIOS.connect.make()));
    o.levels = { ...o.levels, energy_proton: 3, energy_neutron: 1 };
    expect(deserialize(JSON.stringify(o)).levels.energy_nucleon).toBe(3);
  });
  it('첫 발견: 핵자 · 원소 19종 모두 카드가 있고, 할 수 있는 것은 게임 데이터에서 만든다', () => {
    expect(Object.keys(DISCOVERIES).sort()).toEqual([...MADE].sort());
    for (const r of MADE) {
      const d = DISCOVERIES[r];
      expect(d.desc.length, r).toBeGreaterThan(40);
      if (d.z !== undefined) expect([d.p, d.shells!.reduce((a, b) => a + b, 0)], r).toEqual([d.z, d.z]);
    }
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('recipe_boron', 'energy_nucleon:2') });
    expect(discoveryLines(g, 'carbon')[0]).toBe('탄소를 만들 때마다 에너지 +208');
    expect(discoveryLines(g, 'proton')[0]).toBe('양성자를 만들 때마다 에너지 +3');
    const h = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('recipe_carbon') });
    expect(discoveryLines(h, 'carbon')).toContain('해금 트리: 질소 · 산소 조합법');
    expect(discoveryLines(h, 'helium')).toContain('쿼크 · 전자 생산량 업그레이드의 재료');
    expect(recipeLine('hydrogen')).toBe('양성자 1 + 전자 1');
  });
  it('첫 발견 카드는 핵자 · 원소를 처음 만들 때 한 번, 시나리오는 이미 만드는 것을 발견한 채로 연다', () => {
    const g = SCENARIOS.elements.make();
    expect(MADE.every((r) => g.registered.includes(r))).toBe(true);
    const d = SCENARIOS.discovery.make();
    expect(d.registered).not.toContain('carbon');
    tick(d, 1);
    expect(d.events.filter((e) => e.type === 'register').map((e) => (e as { res: string }).res)).toContain('carbon');
  });
  it('첫 공개판 저장을 이어서 할 수 있다', () => {
    const s = JSON.parse(serialize(SCENARIOS.connect.make()));
    s.version = 1; delete s.loose; delete s.wave; s.levels = { connection: 1, manual_electron_generator: 1 };
    for (const r of s.rt) if (r) { delete r.orders; delete r.crafting; }
    const g = deserialize(JSON.stringify(s));
    expect(g.levels).toMatchObject({ manual_quark_generator: 1, quark_queue: 1, recipe_hydrogen: 1 });
    expect(g.levels.manual_electron_generator).toBeUndefined();
    expect(g.levels.connection).toBeUndefined();
    run(g, 2);
  });
  it('새 게임을 시나리오 없이 공간 왜곡 1단계 해금까지 플레이한다', () => {
    const g = ready();
    E.connect(g, p, 33, ASM); E.connect(g, p, 53, ASM);
    let box = -1;
    const gens = [33, 53], asms = [ASM];
    const hand = () => {
      for (const c of gens) startMaking(g, c);
      for (const c of [...asms, ...gens]) if (boost(g, c)) break;
      if (box >= 0 && storeTotal(g.rt[box]!) > 900) emptyStore(g, box);
      tick(g, 0.1);
    };
    const buy = (id: string) => { for (let i = 0; nodeState(g, id) !== 'ready'; i++) { if (i > 40000) throw new Error(`막혔다: ${id}`); hand(); } expect(buyNode(g, id)).toBe(true); };
    const put = (i: number, d: Device) => { while (E.place(g, p, i, d) === 'energy') hand(); };
    buy('basic_storage');
    put(48, { kind: 'manual_storage', rot: 0 }); box = 48;
    E.connect(g, p, ASM, 48);
    for (const id of ['click_boost', 'quark_queue', 'recipe_hydrogen']) buy(id);
    // 공허주머니는 수소가 든다: 핵자 조립기를 하나 더 놓고, 보관함의 양성자와 전자를 이어 수소를 만들어 보관함에 모은다
    const H = 47;
    put(63, { kind: 'manual_electron', rot: 0 }); gens.push(63);
    put(H, { kind: 'manual_assembler', rot: 0 }); asms.push(H);
    for (const [a, b] of [[48, H], [63, H]]) expect(E.connect(g, p, a, b), `${a}→${b}`).toBeNull(); // 보관함 옆이라 수소는 저절로 보관함에 든다
    for (const id of ['click_boost_auto', 'void_pouch', 'auto_generators', 'assembler']) buy(id);
    put(0, { kind: 'gen_up', rot: 0 }); put(1, { kind: 'gen_up', rot: 0 }); put(2, { kind: 'gen_down', rot: 0 });
    put(4, { kind: 'assembler', rot: 0, recipe: 'proton' }); put(6, { kind: 'void_in', rot: 0 });
    for (const [a, b] of [[0, 4], [1, 4], [2, 4], [4, 6]]) expect(E.connect(g, p, a, b)).toBeNull();
    buy('warp_1');
  });
});

describe('선의 경로 (UI U5.3)', () => {
  type P = { x: number; y: number };
  const b = (...cells: number[]) => { const x = new Builder(10); for (const c of cells) x.add({ kind: 'manual_assembler' }, c); return x; };
  const bends = (p: P[]) => p.length - 2;
  const same = (a: number, c: number) => Math.abs(a - c) < 1e-6;
  /** 포트에 붙은 처음 · 끝 토막을 빼면 모든 토막이 골목(칸 사이 정수 줄) 위에 있다 */
  const middle = (p: P[]) => p.slice(1, -2).map((q, i) => ({ q, r: p[i + 2], k: same(q.y, p[i + 2].y) ? 'y' as const : 'x' as const }));
  const inAlleys = (p: P[]) => middle(p).every(({ q, k }) => Math.abs(q[k] - Math.round(q[k])) < 0.1);
  it('선은 칸 위를 지나지 않고 칸 사이 골목으로만 다닌다', () => {
    const g = b(33, 36).grid();
    const row = route(g, { from: 33, to: 36, port: 2 });
    expect(inAlleys(row)).toBe(true);
    expect(bends(row)).toBe(4); // 오른쪽 골목 → 위아래 골목 → 받는 칸 왼쪽 골목
    // 마주 보는 옆 칸은 골목을 건너 곧게 잇는다
    expect(bends(route(b(33, 34).grid(), { from: 33, to: 34, port: 2 }))).toBe(0);
    expect(inAlleys(route(b(53, 45).grid(), { from: 53, to: 45, port: 2 }))).toBe(true);
  });
  it('같은 골목을 함께 쓰는 다른 선은 나란히 비켜 서고, 같은 입력으로 모이는 선은 합쳐진다', () => {
    const x = b(23, 33, 43, 26);
    x.wire([33], 26, 0); x.wire([43], 26, 1);
    const g = x.grid();
    const segs = links(g).filter((l) => !l.auto).flatMap((l) => middle(route(g, l)).map((m) => ({ ...m, key: `${l.to},${l.port}` })));
    for (const a of segs) for (const c of segs) {
      if (a.key === c.key || a.k !== c.k || Math.round(a.q[a.k]) !== Math.round(c.q[c.k])) continue;
      const along = a.k === 'y' ? 'x' : 'y';
      const lo = Math.max(Math.min(a.q[along], a.r[along]), Math.min(c.q[along], c.r[along])), hi = Math.min(Math.max(a.q[along], a.r[along]), Math.max(c.q[along], c.r[along]));
      if (hi - lo > 1e-6) expect(same(a.q[a.k], c.q[c.k])).toBe(false);
    }
    // 33 과 43 은 같은 오른쪽 골목(x = 4)으로 나온다
    expect(new Set(segs.filter((m) => m.k === 'x' && Math.round(m.q.x) === 4).map((m) => m.q.x.toFixed(3))).size).toBeGreaterThan(1);
    // 같은 입력으로 가는 두 선은 같은 줄을 탄다
    const y = b(13, 33, 36); y.wire([13, 33], 36, 0);
    const h = y.grid(), [p, q] = [13, 33].map((f) => route(h, { from: f, to: 36, port: 0 }));
    expect(same(p[p.length - 2].y, q[q.length - 2].y) && same(p[p.length - 2].x, q[q.length - 2].x)).toBe(true);
  });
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
    const need = NODE.quark_production.cost.find((c) => c.resource === 'helium')!.values[0];
    const g = makeGame({ main: b.grid(), levels: levelsFor('recipe_helium'), energy: 2e8, void: { helium: need * 0.3 } });
    g.rt[0]!.store.helium = need * 0.3;
    expect(nodeState(g, 'quark_production')).toBe('poor');
    g.rt[5]!.store.helium = need * 0.6;
    expect(buyNode(g, 'quark_production')).toBe(true);
    expect(g.void.helium ?? 0).toBe(0);
    expect(g.rt[0]!.store.helium ?? 0).toBe(0);
    close(g.rt[5]!.store.helium!, need * 0.2);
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
  it('빈 장치에 청사진을 고르면 차액만 내고 그 청사진과 이어진다. 이름도 바꾼다', () => {
    const { g, main, open } = setup();
    E.place(g, main, 0, warp(hydrogenDesign(3, 1)));
    const bp = E.saveBlueprint(g, open(0), '수소');
    E.place(g, main, 1, E.blankWarp(g, 1));
    const before = g.energy, cost = E.applyCost(g, main, 1, bp.id);
    expect(cost).toBe(price(E.bpDevice(bp)) - price(E.blankWarp(g, 1)));
    expect(E.applyBlueprint(g, main, 1, bp.id)).toBeNull();
    expect(g.energy).toBe(before - cost);
    expect(g.main.cells[1]!.bp).toBe(bp.id);
    expect(g.main.cells[1]!.design).toBe(bp.design);
    expect(E.countPlaced(g, bp.id).total).toBe(2);
    // 2단계 안에는 1단계 청사진만, 1단계 안에는 넣을 수 없다
    E.place(g, main, 2, E.blankWarp(g, 2));
    E.place(g, open(2), 0, E.blankWarp(g, 1));
    expect(E.applyBlueprint(g, open(2), 0, bp.id)).toBeNull();
    E.place(g, main, 3, E.blankWarp(g, 1));
    g.energy = 0;
    expect(E.applyBlueprint(g, main, 3, bp.id)).toBe('energy');
    E.renameBlueprint(g, bp.id, '  수소 공장 ');
    expect(bp.name).toBe('수소 공장');
    E.renameBlueprint(g, bp.id, '   ');
    expect(bp.name).toBe('수소 공장');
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
  it('여럿을 한꺼번에 옮기면 같은 간격으로 가고 선 · 상태가 따라간다. 하나라도 걸리면 그대로', () => {
    const g = SCENARIOS.auto.make(), p = E.mainPlace(), n = g.main.size;
    run(g, 1);
    const list = [0, 1, 2, 3, 4, 5, 6].filter((i) => g.main.cells[i]), kinds = list.map((i) => g.main.cells[i]!.kind), wires = g.main.wires.length;
    const out = g.last.fx.energy, energy = g.energy;
    expect(E.moveMany(g, p, list, 0, -1)).toBe('occupied');
    expect(E.moveMany(g, p, list, 0, n)).toBe('occupied');
    // 자기 무리끼리는 겹쳐도 된다
    expect(E.moveMany(g, p, list, 1, 0)).toBeNull();
    expect(E.moveMany(g, p, list.map((i) => i + 1), 0, 5)).toBeNull();
    expect(list.map((i) => g.main.cells[i + 1 + 5 * n]?.kind)).toEqual(kinds);
    expect(list.every((i) => !g.main.cells[i] || list.includes(i - 1 - 5 * n))).toBe(true);
    expect(g.main.wires).toHaveLength(wires);
    expect(g.energy).toBe(energy);
    run(g, 1);
    close(g.last.fx.energy, out);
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
    close(g.last.fx.made.hydrogen!, 60 * 5 * 25 ** 9 * 1e40);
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
