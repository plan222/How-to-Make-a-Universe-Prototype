import { readFileSync, readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { analyze, evaluate, type Env } from '../../src/core/analysis';
import { BASE_STATS, CELL_TIME, ELEMENTS, MADE, chainEnergy, energyOf, type Res, type Stats } from '../../src/core/data';
import { pipesAt, pipesOf, routePipe } from '../../src/core/pipe';
import { DISCOVERIES, discoveryLines, recipeLine } from '../../src/core/discoveries';
import { RESULT, ioOf, links, midIndex, portPoint, price, supplyId, type Design, type Device } from '../../src/core/design';
import { CELESTIALS, celNeed } from '../../src/core/celestial';
import { fmt } from '../../src/core/format';
import { START_CELL, acceptsItem, autoTap, celBlock, celEta, celGauges, celSplit, handPickHint, boost, buyNode, canRecipe, catchSky, findCel, giveItem, have, nextGoal, makeTime, pending, dropLoose, emptyStore, makeGame, newGame, nodeState, refresh, startMaking, statsOf, storeTotal, surgeOf, tick, type Game } from '../../src/core/game';
import * as E from '../../src/core/edit';
import { deserialize, serialize } from '../../src/core/save';
import { share } from '../../src/core/solver';
import { NODE, NODES, computeStats, nextCost, validateTree, type TreeData } from '../../src/core/tree';
import { fillLevel, route } from '../../src/ui/scene';
import { guide } from '../../src/ui/guide';
import type { Store } from '../../src/app/store';
import { AUTO, BIG_CEL, Builder, SCENARIOS, hydrogenZone, levelsFor, stack, zone } from '../../src/app/scenarios';

const env = (s: Partial<Stats> = {}): Env => ({ ...BASE_STATS, voidFull: false, celWants: [], ...s });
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
    expect(NODES).toHaveLength(47);
    const bad = structuredClone({ nodes: NODES, resources: [], stats: [] }) as TreeData;
    bad.nodes[1].requires.all[0].node = 'nope';
    bad.nodes[2].cost[0].values.push(1);
    bad.nodes[3].cost[0].resource = 'gold';
    expect(validateTree(bad)).toHaveLength(3);
  });
  it('업그레이드 수치', () => {
    const s = computeStats({ click_boost: 1, quark_queue: 4, quark_queue_v2: 2, quark_production_v1: 5, void_io_speed: 4, void_capacity: 3, quark_production: 30 });
    expect(s).toMatchObject({ output_queue: 20, click_boost: 0.1, make_queue: 15, manual_quark_time: 0.5, carry_rate: 1, void_io_speed: 32, void_capacity: 1e6, assembly_ratio: 1 });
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
  it('수소 한 줄은 360 E, 초당 수소 1 · 6 E. 구역 값은 안의 장치 가격 합뿐이다', () => {
    const d = hydrogenZone(1), a = analyze(d, env());
    close(a.modes[0].out, 1); close(a.modes[0].fx.energy, 6);
    expect(price(zone(d))).toBe(360);
  });
  it.each([1, 1e10, 1e30])('배율 %d 에서도 같은 비율', (m) => {
    const a = analyze(hydrogenZone(5), env({ quark_production: m, electron_production: m, assembly_ratio: 4 }));
    close(a.modes[0].out, 5 * m); close(a.modes[0].fx.energy, 30 * m);
  });
  it('업쿼크 하나면 양성자 1/2, 다운쿼크 생성기는 절반만 일한다', () => {
    const b = new Builder(10, 1);
    b.add({ kind: 'assembler', recipe: 'proton' }, 22);
    b.add({ kind: 'gen_up', rot: 1 }, 12);
    b.add({ kind: 'gen_down' }, 30);
    b.wire([12], 22, 0); b.wire([30], 22, 2); b.wire([22], RESULT, 0);
    const a = analyze(b.design(), env());
    expect(a.outRes).toBe('proton'); close(a.modes[0].out, 0.5); close(a.grid.cells[30]!.act, 0.5);
  });
  it('구역끼리: 결과구와 공급구를 이으면 2단 구역의 결과로 나간다. 마주 보아도 저절로 이어지지 않는다 (PRD 6.9 예시 2)', () => {
    const p = new Builder(10, 1);
    p.wire([p.asm('proton', p.many('gen_up', 2), p.many('gen_down', 1))], RESULT, 0);
    const h = new Builder(10, 1);
    h.supply = [null, null, 'proton'];
    h.wire([h.asm('hydrogen', [supplyId(2)], h.many('gen_electron', 1))], RESULT, 0);
    const b = new Builder(3, 2);
    b.add(zone(p.design()), 3); b.add(zone(h.design()), 4);
    b.wire([4], RESULT, 0);
    expect(links(b.design()).find((l) => l.from === 3)).toBeUndefined();
    expect(analyze(b.design(), env()).modes[0]?.out ?? 0).toBe(0);
    b.wire([3], 4, 2);
    const a = analyze(b.design(), env());
    expect(a.outRes).toBe('hydrogen'); close(a.modes[0].out, 1); close(a.modes[0].fx.energy, 6);
  });
  it('한 조립기가 덜 쓰는 재료는 다른 조립기가 쓴다', () => {
    const b = new Builder(10, 1);
    const u = b.many('gen_up', 2), d1 = b.many('gen_down', 1);
    const half = b.add({ kind: 'gen_electron' }); // 전혀 안 쓰이는 장치
    const a1 = b.asm('proton', u, d1), a2 = b.asm('proton', u);
    b.wire([a1, a2], RESULT, 0);
    const a = analyze(b.design(), env());
    close(a.modes[0].out, 1);
    expect(a.grid.cells[a2]!.reason).toBe('short');
    expect(a.grid.cells[half]!.reason).toBe('noOutput');
  });
  it('조립기 입력 하나에는 한 종류만. 보관함은 섞어 받고, 보관함 고리에서도 멈추지 않는다', () => {
    const b = new Builder(10);
    const u = b.many('gen_up', 1), d = b.many('gen_down', 1);
    const s1 = b.add({ kind: 'storage' }, 53), s2 = b.add({ kind: 'storage' }, 73);
    b.wire([...u, ...d], s1); b.wire([s1], s2); b.wire([s2], s1);
    const a = b.add({ kind: 'assembler', recipe: 'proton' }, 37); b.wire([...u, ...d], a, 0);
    const r = evaluate(b.grid(), env());
    expect(r.links.filter((l) => l.bad === 'mixed')).toHaveLength(1);
    expect(r.links.filter((l) => l.bad === 'loop')).toHaveLength(1);
    close((r.cellFx[s1]!.stored.up_quark ?? 0) + r.cellFx[s2]!.stored.up_quark!, 1); // 조립기는 다운쿼크가 없어 돌지 않는다
    close(r.cellFx[s1]!.stored.down_quark!, 1);
  });
  it('9단: 1단 산출 × 하위 구역 수의 곱 (3² · 4² · … · 10²), 비용도 겹침마다 재귀로', () => {
    let d = hydrogenZone(5);
    for (let t = 2; t <= 9; t++) d = stack(d);
    expect(d.tier).toBe(9);
    const k = (3 * 4 * 5 * 6 * 7 * 8 * 9 * 10) ** 2, t = performance.now();
    const a = analyze(d, env({ assembly_ratio: 4 }));
    close(a.modes[0].out, 5 * k);
    close(a.modes[0].fx.energy, 30 * k);
    expect(performance.now() - t).toBeLessThan(200);
    close(price(zone(d)), price(zone(hydrogenZone(5))) * k);
  });
  it('공급을 보관함으로 곧장 보내면 나머지 장치의 가동률과 엮이지 않는다', () => {
    const b = new Builder(10, 1);
    b.supply = [null, null, 'hydrogen'];
    const s = b.add({ kind: 'storage' }, 55);
    b.wire([supplyId(2)], s);
    const [u1, u2, dn, el] = (['gen_up', 'gen_up', 'gen_down', 'gen_electron'] as const).map((kind) => b.add({ kind }));
    b.wire([b.asm('hydrogen', [b.asm('proton', [u1, u2], [dn])], [el])], RESULT, 0);
    const box = new Builder(10, 1);
    box.supply = [null, null, 'hydrogen'];
    box.wire([supplyId(2)], box.add({ kind: 'storage' }, 55));
    const m = new Builder(3);
    const src = m.add(zone(hydrogenZone(4, 4)), 3), mid = m.add(zone(b.design()), 4), end = m.add(zone(box.design()), 5);
    m.wire([src], mid); m.wire([mid], end);
    const r = evaluate(m.grid(), env());
    expect([src, mid, end].map((i) => r.cells[i]!.reason)).toEqual(['ok', 'ok', 'ok']);
    close(r.cellFx[mid]!.stored.hydrogen!, 4); close(r.cellFx[end]!.stored.hydrogen!, 1);
  });
});

describe('초반 시나리오 (PRD 10.1)', () => {
  // 8 × 8 시작 판: 핵자 조립기가 가운데(27), 업쿼크 생성기는 왼쪽 위(18), 다운쿼크 생성기는 왼쪽 아래(34)
  const ASM = START_CELL, p = E.mainPlace();
  const feed = (g: Game, res: string) => { const l = g.loose.find((x) => x.res === res)!; return dropLoose(g, l, 3.5, 3.5); };
  const make = (g: Game, ...q: string[]) => { for (const r of q) expect(feed(g, r)).toBe(true); run(g, 1.2); };
  const P = ['up_quark', 'up_quark', 'down_quark'], N = ['up_quark', 'down_quark', 'down_quark'];
  const left = (g: Game) => ['up_quark', 'down_quark'].map((r) => g.loose.filter((l) => l.res === r).length);
  const five = () => { const g = newGame(); make(g, ...P); make(g, ...N); for (let i = 0; i < 3; i++) make(g, ...P); return g; };
  const ready = () => {
    const g = five();
    expect(buyNode(g, 'manual_quark_generator')).toBe(true);
    E.place(g, p, 18, { kind: 'manual_up', rot: 0 }); E.place(g, p, 34, { kind: 'manual_down', rot: 0 });
    return g;
  };
  it('양성자 → 중성자 → 자유 조립으로 5 E. 첫 해금은 하나뿐이고, 사면 남은 쿼크가 사라진다', () => {
    const g = newGame();
    expect(left(g)).toEqual([2, 1]);
    expect(NODES.filter((n) => nodeState(g, n.id) !== 'locked').map((n) => n.id)).toEqual(['manual_quark_generator']);
    expect(E.place(g, p, 9, { kind: 'manual_up', rot: 0 })).toBe('locked');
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
      for (const l of g.loose) { expect(l.x > 0 && l.y > 0 && l.x < 8 && l.y < 8).toBe(true); expect(Math.floor(l.y) * 8 + Math.floor(l.x)).not.toBe(ASM); }
    }
  });
  it('한 번 놓아 본 장치는 철거해도 다시 놓으라는 안내가 나오지 않는다. 저장해도 기억한다', () => {
    const g = ready(), at = (h: Game) => guide({ game: h, view: [], screen: null, placing: null, mode: null, sel: [] } as unknown as Store);
    expect(g.built).toEqual(expect.arrayContaining(['manual_assembler', 'manual_up', 'manual_down']));
    expect(at(g)?.text).not.toContain('판에 놓기');
    g.levels.click_boost = 1; g.levels.quark_queue = 1; g.levels.basic_storage = 1;
    expect(E.remove(g, p, [18])).toBeNull();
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
    expect(E.place(g, p, 9, { kind: 'manual_up', rot: 0 })).toBe('energy');
    g.energy = 20;
    expect(E.place(g, p, 9, { kind: 'manual_up', rot: 0 })).toBeNull();
    expect(g.energy).toBe(0);
    expect(E.connect(g, p, 18, ASM)).toBeNull();
    expect(E.remove(g, p, [ASM])).toBe('locked');
    expect(E.move(g, p, ASM, 29)).toBeNull();
    expect(g.main.cells[29]?.kind).toBe('manual_assembler');
    expect(g.rt[29]!.queue).toHaveLength(5);
    expect(g.main.wires[0]).toMatchObject({ from: 18, to: 29 });
    expect(E.move(g, p, 29, 18)).toBe('occupied');
  });
  it('전자 수동 생성기도 첫 1대 무료', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), energy: 100 });
    expect(E.place(g, p, 41, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(g.energy).toBe(100);
    expect(E.place(g, p, 42, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(g.energy).toBe(80);
  });
  it('기초 보관함은 양성자 · 중성자 10개로 산다. 첫 1대는 무료이고 생성기 · 조립기에서 받는다', () => {
    const g = ready();
    for (let i = 0; i < 12; i++) { startMaking(g, 18); startMaking(g, 34); run(g, 1.1); }
    expect(nodeState(g, 'basic_storage')).toBe('poor'); // 쿼크는 세지 않는다
    g.rt[ASM]!.queue.push('neutron', 'neutron', 'neutron', 'proton', 'proton', 'proton');
    g.rt[18]!.queue = []; g.rt[34]!.queue = [];
    expect(buyNode(g, 'basic_storage')).toBe(true);
    expect(g.rt[ASM]!.queue).toHaveLength(1);
    expect(g.energy).toBe(0);
    g.rt[ASM]!.queue = Array(5).fill('proton');
    expect(E.place(g, p, 45, { kind: 'manual_storage', rot: 0 })).toBeNull();
    for (const f of [18, 34, ASM]) expect(E.connect(g, p, f, 45), `${f}`).toBeNull();
    startMaking(g, 18); startMaking(g, 34); run(g, 10);
    expect(g.rt[45]!.store).toEqual({ up_quark: 1, down_quark: 1, proton: 5 });
    // 보관함에서 조립기로 되돌려 쓸 수도 있다
    g.rt[45]!.store = { up_quark: 2, down_quark: 1 };
    // 선 하나는 한 종류만 나르니 입력마다 따로 잇는다
    expect(E.connect(g, p, 45, ASM)).toBeNull();
    run(g, 6);
    expect([g.energy, g.rt[45]!.store]).toEqual([0, { down_quark: 1 }]);
    expect(E.connect(g, p, 45, ASM)).toBeNull();
    run(g, 6);
    expect(g.energy).toBe(1);
    expect(new Set(g.main.wires.filter((w) => w.from === 45).map((w) => w.port)).size).toBe(2);
    E.disconnect(g, p, g.main.wires.find((w) => w.from === 45)!);
    expect(g.main.wires.filter((w) => w.from === 45)).toHaveLength(1);
    expect(Object.keys(g.rt[ASM]!.lock)).toHaveLength(1);
  });
  /** 왼쪽 줄에 한 칸씩 띄워 업 2 · 다운 2 (9 · 25 · 41 · 57), 가운데 조립기 */
  const UPS = [9, 25], DOWNS = [41, 57];
  const column = () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue'), energy: 1000 });
    g.main = { ...g.main, wires: [] };
    E.remove(g, p, [18, 34]);
    [...UPS, ...DOWNS].forEach((c, i) => E.place(g, p, c, { kind: i < 2 ? 'manual_up' : 'manual_down', rot: 0 }));
    return g;
  };
  const portsOf = (g: Game) => Object.fromEntries(g.main.wires.map((w) => [w.from, w.port]));
  it('입력 하나는 먼저 이은 종류가 차지한다', () => {
    const g = column();
    for (const c of [25, 9, 41, 57]) expect(E.connect(g, p, c, ASM, 2), `${c}`).toBeNull(); // 모두 왼쪽 입력을 겨눈다
    const w = portsOf(g);
    expect([w[25], w[9]]).toEqual([2, 2]);
    expect(w[41]).toBe(w[57]);
    expect(w[41]).not.toBe(2);
    // 세 입력이 다 차면 다른 종류는 이을 수 없다
    const h = column();
    for (const [c, port] of [[25, 2], [9, 0], [41, 1]]) expect(E.connect(h, p, c, ASM, port), `${c}`).toBeNull();
    expect(h.main.wires.map((x) => x.port).sort()).toEqual([0, 1, 2]);
    h.levels = levelsFor('recipe_hydrogen'); E.place(h, p, 13, { kind: 'manual_electron', rot: 0 });
    expect(E.connect(h, p, 13, ASM)).toContain('같은 종류만');
  });
  it('핵자 조립기는 종류마다 6개까지 더 받아 두고, 조립 칸이 비면 올린다', () => {
    const g = column();
    for (const c of [25, 41]) { expect(E.connect(g, p, c, ASM)).toBeNull(); g.rt[c]!.queue = Array(12).fill(c === 25 ? 'up_quark' : 'down_quark'); }
    g.rt[41]!.queue = [];
    run(g, 15);
    expect([g.rt[ASM]!.slots.length, g.rt[ASM]!.stock.length, g.rt[25]!.queue.length]).toEqual([2, 6, 4]);
    g.rt[41]!.queue = Array(4).fill('down_quark'); // 업쿼크가 가득해도 다운쿼크 자리는 따로 있다
    run(g, 12);
    expect(g.energy - 1000 + 40).toBe(4);
    expect(deserialize(serialize(g)).rt[ASM]!.stock).toEqual(g.rt[ASM]!.stock);
  });
  it('한 칸에는 20개까지. 모두 가득 차도 핵자가 10개 넘으니 막히지 않는다', () => {
    const g = ready();
    E.connect(g, p, 18, ASM); E.connect(g, p, 34, ASM);
    for (let i = 0; i < 4000; i++) { startMaking(g, 18); startMaking(g, 34); tick(g, 0.1); }
    expect([18, 34, ASM].map((c) => g.rt[c]!.queue.length)).toEqual([20, 20, 20]);
    expect(startMaking(g, 18)).toBe(false);
    expect(nodeState(g, 'basic_storage')).toBe('ready');
  });
  it('클릭 강화: 1레벨은 0.1초씩, 0.1초에 한 번만', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage') });
    startMaking(g, 18);
    expect(boost(g, 18)).toBe(false);
    g.energy = 10; buyNode(g, 'click_boost');
    expect([boost(g, 18), boost(g, 18)]).toEqual([true, false]);
    expect(g.rt[18]!.making).toBeCloseTo(0.1);
    tick(g, 0.1);
    expect(boost(g, 18)).toBe(true);
    expect(g.rt[18]!.making).toBeCloseTo(0.3);
    g.clickWait = 0;
    expect(boost(g, ASM)).toBe(false);
  });
  it('생산 대기: 생성기는 예약 수, 핵자 조립기는 만드는 중 + 지금 재료로 더 만들 수 있는 수', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue:2') });
    g.main = { ...g.main, wires: [] };
    expect(pending(g, 18)).toMatchObject({ progress: -1, wait: 0, full: false });
    startMaking(g, 18);
    expect(pending(g, 18)).toMatchObject({ progress: 0, wait: 2, full: true });
    run(g, 1.05);
    expect(pending(g, 18)).toMatchObject({ wait: 1, full: false });
    expect(pending(g, 18)!.progress).toBeGreaterThan(0);
    const a = g.rt[ASM]!;
    a.slots = ['up_quark', 'up_quark']; a.stock = ['down_quark', 'up_quark', 'down_quark', 'down_quark', 'up_quark'];
    expect(pending(g, ASM)!.wait).toBe(2);
    expect(pending(g, 9)).toBeNull();
  });
  it('쿼크 대기열 증가: 한 번 눌러 2개를 만든다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue:1') });
    g.main = { ...g.main, wires: [] };
    startMaking(g, 18); run(g, 3);
    expect(g.rt[18]!.queue).toHaveLength(2);
  });
  it('수동 쿼크 생성 속도: 업 · 다운쿼크 생성기만 빨라진다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_production_v1') });
    expect(makeTime(g, 'manual_up')).toBeCloseTo(0.5);
    expect(makeTime(g, 'manual_electron')).toBe(1);
    expect(makeTime(g, 'manual_assembler')).toBe(1);
    g.main = { ...g.main, wires: [] };
    startMaking(g, 18); run(g, 2.1);
    expect(g.rt[18]!.queue.length).toBe(4);
  });
  it('자동 생성기 → 핵자 조립기 → 기초 보관함', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('assembler'), energy: 1000 });
    for (const [c, kind] of [[9, 'gen_up'], [41, 'gen_down']] as const) { expect(E.place(g, p, c, { kind, rot: 0 })).toBeNull(); expect(E.connect(g, p, c, ASM), `${c}`).toBeNull(); }
    E.place(g, p, 13, { kind: 'gen_up', rot: 0 }); E.place(g, p, 45, { kind: 'manual_storage', rot: 0 });
    expect(E.connect(g, p, ASM, 45)).toBeNull(); expect(E.connect(g, p, 13, 45)).toBeNull();
    run(g, 60);
    const total = Object.values(g.rt[45]!.store).reduce((a, x) => a + x, 0);
    expect(g.rt[45]!.store.up_quark).toBeGreaterThan(10);
    expect((g.rt[45]!.store.proton ?? 0) + (g.rt[45]!.store.neutron ?? 0)).toBeGreaterThan(5);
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
      E.place(g, p, 41, { kind: 'gen_up', rot: 0 }); E.place(g, p, 44, { kind: 'manual_storage', rot: 0 });
      E.connect(g, p, 41, 44);
      run(g, 1);
      g.clickWait = 0;
      return g;
    };
    const got = (g: Game, sec: number) => { const b = g.rt[44]!.store.up_quark ?? 0; run(g, sec); return (g.rt[44]!.store.up_quark ?? 0) - b; };
    expect(boost(make([]), 41)).toBe(false); // 클릭 강화만으로는 자동 장치가 빨라지지 않는다
    const g = make(['auto_click:1']);
    expect(boost(g, 41)).toBe(true);
    expect(boost(g, 41)).toBe(false); // 0.1초 쿨타임
    expect(got(g, 5)).toBeCloseTo(10, 0); // 5초 동안 2배
    expect(got(g, 2)).toBeCloseTo(2, 0);
    g.clickWait = 0;
    expect(boost(g, 44)).toBe(false); // 받기만 하는 장치는 아니다
    const h = make(['auto_click:12', 'auto_click_mult:8']);
    expect([h.stats.auto_click, h.stats.auto_click_mult]).toEqual([60, 10]);
    boost(h, 41);
    expect(got(h, 10)).toBeCloseTo(100, 0);
  });
  it('생성기만 가속해도 늘어난 재료만큼 조립기가 더 만든다. 재료가 그대로면 조립기 가속은 소용없다', () => {
    const energy = (cells: number[]) => {
      const g = SCENARIOS.auto.make();
      for (let t = 0; t < 40; t++) { for (const c of cells) g.rt[c]!.surge = 5; tick(g, 0.05); }
      return g.last.fx.energy;
    };
    close(energy([]), 6);
    close(energy([...AUTO.u, AUTO.d, AUTO.e]), 12); // 생성기 넷 → 양성자 · 수소 조립기 모두 2배
    close(energy([...AUTO.u, AUTO.d]), 6); // 전자가 그대로라 수소는 늘지 않는다
    close(energy([AUTO.p, AUTO.h]), 6);
  });
  it('클릭 자동화: 올려 둔 칸을 0.1초마다 저절로 누른다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('click_boost:1'), energy: 0 });
    g.main = { ...g.main, wires: [] };
    expect(autoTap(g, 18)).toBe(false); // 노드가 없으면 아무 일도 없다
    expect(g.rt[18]!.making).toBe(-1);
    const h = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('click_boost_auto') });
    h.main = { ...h.main, wires: [] };
    expect([autoTap(h, 18), autoTap(h, 18)]).toEqual([true, false]); // 누른 것처럼 만들기 시작, 간격 제한
    for (let i = 0; i < 15; i++) { tick(h, 0.1); autoTap(h, 18); }
    // 1.5초 동안 한 번 누르면 1개, 자동화는 계속 다시 만들고 0.1초씩 당겨 더 많이
    expect(h.rt[18]!.queue.length).toBeGreaterThanOrEqual(2);
    // 자동 장치는 따로 사야 한다
    const a = makeGame({ ...SCENARIOS.auto.make(), levels: levelsFor('assembler', 'auto_click', 'click_boost_auto') });
    const gen = a.main.cells.findIndex((c) => c?.kind === 'gen_up');
    expect(autoTap(a, gen)).toBe(false);
    // 자동 장치 클릭 가속 자동화는 첫 빛(두 번째 천체)의 보상이다
    const b = makeGame({ ...SCENARIOS.auto.make(), levels: levelsFor('assembler', 'auto_click'), cel: { k: 2, got: {} } });
    expect(autoTap(b, gen)).toBe(true);
    expect(b.events.filter((e) => e.type === 'surge')).toHaveLength(1);
    tick(b, 0.1); b.events.length = 0;
    expect(autoTap(b, gen)).toBe(true);
    expect(b.events.filter((e) => e.type === 'surge')).toHaveLength(0); // 이어 누르면 알림은 처음 한 번
    expect(b.rt[gen]!.surge).toBe(b.stats.auto_click);
  });
  it('양성자 · 중성자 에너지 노드는 하나다', () => {
    expect(NODE.energy_nucleon.cost[0].values).toEqual([10, 50, 200, 800]);
    const s = computeStats({ energy_nucleon: 2 });
    expect([energyOf(s, 'proton'), energyOf(s, 'neutron')]).toEqual([3, 3]);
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
  it('옛 저장(공간 왜곡 장치 구조)은 읽지 않는다 — 새로 시작한다', () => {
    const s = JSON.parse(serialize(SCENARIOS.connect.make()));
    for (const v of [1, 2]) expect(() => deserialize(JSON.stringify({ ...s, version: v }))).toThrow();
  });
  it('새 게임을 시나리오 없이 공간 확장 2 까지 플레이한다 (8 × 8 → 16 × 16 → 3 × 3)', () => {
    const g = ready();
    E.connect(g, p, 18, ASM); E.connect(g, p, 34, ASM);
    let box = -1;
    let gens = [18, 34], asms = [ASM];
    const hand = () => {
      for (const c of gens) startMaking(g, c);
      for (const c of [...asms, ...gens]) if (boost(g, c)) break;
      if (box >= 0 && storeTotal(g.rt[box]!) > 900) emptyStore(g, box);
      tick(g, 0.1);
    };
    const buy = (id: string) => { for (let i = 0; nodeState(g, id) !== 'ready'; i++) { if (i > 40000) throw new Error(`막혔다: ${id}`); hand(); } expect(buyNode(g, id)).toBe(true); };
    const put = (i: number, d: Device) => { while (E.place(g, p, i, d) === 'energy') hand(); };
    buy('basic_storage');
    put(45, { kind: 'manual_storage', rot: 0 }); box = 45;
    expect(E.connect(g, p, ASM, 45)).toBeNull();
    for (const id of ['click_boost', 'quark_queue', 'recipe_hydrogen']) buy(id);
    // 공허주머니는 수소가 든다: 핵자 조립기를 하나 더 놓고, 보관함의 양성자와 전자를 이어 수소를 만들어 보관함에 모은다
    const H = 30;
    put(13, { kind: 'manual_electron', rot: 0 }); gens.push(13);
    put(H, { kind: 'manual_assembler', rot: 0 }); asms.push(H);
    for (const [a, b] of [[45, H], [13, H], [H, 45]]) expect(E.connect(g, p, a, b), `${a}→${b}`).toBeNull();
    // 공간 확장 1: 8 × 8 이 16 × 16 의 가운데로 (사방 4칸)
    buy('expand_1');
    const at = (i: number) => (Math.floor(i / 8) + 4) * 16 + (i % 8) + 4;
    expect(g.main.size).toBe(16);
    gens = gens.map(at); asms = asms.map(at); box = at(box);
    expect(g.main.cells[box]?.kind).toBe('manual_storage');
    for (const id of ['click_boost_auto', 'void_pouch', 'auto_generators', 'assembler']) buy(id);
    // 왼쪽 위 빈 곳에 자동 양성자 줄: 업 둘은 조립기 위 입력, 다운은 왼쪽 입력, 조립기 오른쪽에 공허주머니 입구
    put(0, { kind: 'gen_up', rot: 0 }); put(2, { kind: 'gen_up', rot: 0 }); put(32, { kind: 'gen_down', rot: 0 });
    put(34, { kind: 'assembler', rot: 0, recipe: 'proton' }); put(36, { kind: 'void_in', rot: 0 });
    for (const [a, b, port] of [[0, 34, 0], [2, 34, 0], [32, 34, 2], [34, 36, -1]]) expect(E.connect(g, p, a, b, port), `${a}→${b}`).toBeNull();
    buy('expand_2');
    expect([g.stage, g.main.size, g.main.cells[4]?.kind]).toEqual([2, 3, 'zone']);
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
  it('옆 칸에서 출력과 입력이 마주 보아도 저절로 이어지지 않는다. 판 테두리 포트는 늘 변의 정가운데다', () => {
    const b = new Builder(10, 1);
    b.add({ kind: 'gen_up' }, 0); b.add({ kind: 'storage' }, 1);
    b.supply = ['up_quark', null, null];
    b.add({ kind: 'storage' }, 4); // 위 변 가운데 근처
    expect(links(b.design())).toHaveLength(0);
    expect([portPoint(10, supplyId(0)), portPoint(10, RESULT), portPoint(3, supplyId(2)), portPoint(4, supplyId(1))]).toEqual([{ x: 5, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 1.5 }, { x: 2, y: 4 }]);
    // 짝수 변의 포트는 골목(두 칸 사이)으로 곧게 들어온다
    b.wire([supplyId(0)], 4); b.wire([0], RESULT, 0);
    const d = b.design(), top = route(d, { from: supplyId(0), to: 4, port: 2 }), out = route(d, { from: 0, to: RESULT, port: 0 });
    expect(top[0]).toEqual({ x: 5, y: -0.12 });
    expect(out[out.length - 1]).toEqual({ x: 10.12, y: 5 });
  });
  it('같은 골목을 함께 쓰는 다른 선은 나란히 비켜 서고, 같은 입력으로 모이는 선은 합쳐진다', () => {
    const x = b(23, 33, 43, 26);
    x.wire([33], 26, 0); x.wire([43], 26, 1);
    const g = x.grid();
    const segs = links(g).flatMap((l) => middle(route(g, l)).map((m) => ({ ...m, key: `${l.to},${l.port}` })));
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
    b.add({ kind: 'void_out', res: 'helium' }, 0); b.add({ kind: 'storage' }, 1); b.wire([0], 1);
    const g = makeGame({ main: b.grid(), void: { helium: 5 } });
    run(g, 60);
    close(g.rt[1]!.store.helium! + (g.void.helium ?? 0), 5);
    expect(g.rt[1]!.store.helium!).toBeGreaterThan(4.9);
  });
  it('철거는 전액 환불, 재료가 든 보관함은 철거할 수 없다', () => {
    const g = makeGame({ levels: levelsFor('expand_1', 'storage', 'auto_generators'), energy: 1000 }), p = E.mainPlace();
    E.place(g, p, 0, { kind: 'storage', rot: 0 }); E.place(g, p, 1, { kind: 'gen_up', rot: 0 });
    expect(g.energy).toBe(1000 - 100 - 50);
    g.rt[0]!.store.helium = 3;
    expect(E.remove(g, p, [0, 1])).toBe('stored');
    expect(g.energy).toBe(900);
    g.rt[0]!.store = {};
    expect(E.remove(g, p, [0])).toBeNull();
    expect(g.energy).toBe(1000);
  });
  it('원소 비용은 공허주머니와 모든 보관함에서 빠진다', () => {
    const b = new Builder(10);
    b.add({ kind: 'storage' }, 0); b.add({ kind: 'storage' }, 5);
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
  });
});

describe('공간 확장과 구역 (PRD 6장)', () => {
  const top = E.mainPlace(), inside = (...path: number[]): E.Place => ({ path });
  it('확장 1: 8 × 8 이 16 × 16 의 가운데(사방 4칸)로. 배치 · 선 · 낱개가 그대로다', () => {
    const g = SCENARIOS.connect.make();
    g.rt[18]!.queue = ['up_quark'];
    g.energy = 1e4;
    expect(buyNode(g, 'expand_1')).toBe(true);
    // (2, 2) → (6, 6), (3, 3) → (7, 7)
    expect([g.stage, g.main.size, g.main.cells[102]?.kind, g.main.cells[119]?.kind]).toEqual([1, 16, 'manual_up', 'manual_assembler']);
    expect(g.main.wires).toContainEqual(expect.objectContaining({ from: 102, to: 119, port: 0, path: [103] }));
    expect(g.rt[102]!.queue).toEqual(['up_quark']);
    expect(g.events).toContainEqual({ type: 'expand', stage: 1 });
  });
  it('확장 2: 판이 1단 구역이 되어 3 × 3 의 가운데에 앉는다. 생산은 그대로, 보관함에 든 것은 그 칸의 합으로 남는다', () => {
    const g = SCENARIOS.expand2.make();
    run(g, 2);
    const e = g.last.fx.energy, h = g.rt.reduce((s, x) => s + (x?.store.hydrogen ?? 0), 0);
    expect(h).toBeGreaterThan(1);
    expect(buyNode(g, 'expand_2')).toBe(true);
    expect([g.stage, g.main.size, g.main.cells.filter((c) => c).length]).toEqual([2, 3, 1]);
    expect(g.main.cells[4]!.design).toMatchObject({ tier: 1, size: 16 });
    close(g.rt[4]!.store.hydrogen!, h);
    run(g, 1);
    close(g.last.fx.energy, e);
  });
  it('확장 3 ~ 9: 옛 판은 새 판의 가운데, 짝수면 조금 왼쪽 위 (⌊(k − 1) / 2⌋)', () => {
    const h = SCENARIOS.zone2.make();
    for (let s = 3; s <= 9; s++) {
      h.energy = 1e60; expect(buyNode(h, `expand_${s}`)).toBe(true);
      const n = s + 1, m = Math.floor((n - 1) / 2);
      expect(midIndex(n)).toBe(m);
      expect([h.main.size, h.main.cells.filter((c) => c).length, h.main.cells[m * n + m]?.design?.tier]).toEqual([n, 1, s - 1]);
    }
  });
  it('구역 안에 놓으면 바로 내고 빼면 바로 돌려받는다. 수동 장치는 구역 안에, 기본 장치는 구역 화면에 놓을 수 없다', () => {
    const g = SCENARIOS.zone2.make(), e = g.energy;
    expect(E.place(g, inside(0), 0, { kind: 'gen_up', rot: 0 })).toBeNull();
    expect([g.energy, g.main.cells[0]?.kind]).toEqual([e - 50, 'zone']);
    expect(E.place(g, inside(0), 1, { kind: 'manual_up', rot: 0 })).toBe('manual');
    expect(E.place(g, top, 1, { kind: 'gen_up', rot: 0 })).toBe('tier');
    expect(E.place(g, top, 1, { kind: 'celestial', rot: 0 })).toBe('locked');
    expect(E.remove(g, inside(0), [0])).toBeNull();
    expect(g.energy).toBe(e);
    // 구역은 돌지 않고 옮기지 않는다
    E.rotate(g, top, [4]);
    expect(g.main.cells[4]!.rot).toBe(0);
    expect(E.moveMany(g, top, [4], 1, 0)).toBe('tier');
  });
  it('구역 복사: 빈 칸은 가격 합, 찬 칸은 차액. 새 구역에 없는 공급 자리로 들어오던 선은 끊긴다', () => {
    const g = SCENARIOS.zone2.make(), src = g.main.cells[4]!, cost = price(src);
    let e = g.energy;
    expect(E.pasteZone(g, top, 0, src)).toBeNull();
    expect(g.energy).toBe(e - cost);
    const small = zone(hydrogenZone(1));
    e = g.energy;
    expect(E.pasteZone(g, top, 0, small)).toBeNull();
    expect(g.energy).toBe(e + cost - price(small));
    // 공급을 받는 구역에 선을 이어 두고, 공급이 없는 구역으로 덮어쓴다
    const fed = new Builder(10, 1);
    fed.supply = [null, null, 'hydrogen'];
    fed.wire([supplyId(2)], fed.add({ kind: 'storage' }, 55));
    expect(E.pasteZone(g, top, 2, zone(fed.design()))).toBeNull();
    expect(E.connect(g, top, 0, 2)).toBeNull();
    expect(E.pasteZone(g, top, 2, small)).toBeNull();
    expect(g.main.wires.filter((w) => w.to === 2)).toHaveLength(0);
    g.energy = 0;
    expect(E.pasteZone(g, top, 6, src)).toBe('energy');
  });
  it('판 전체 복사: 원본은 두고 나머지를 모두. 에너지가 모자라면 왼쪽 위부터 살 수 있는 만큼', () => {
    const g = SCENARIOS.zone2.make(), src = g.main.cells[4]!, one = price(src);
    run(g, 0.5);
    const base = g.last.fx.energy;
    g.energy = one * 3 + 1;
    expect(E.fillPlan(g, top, 4)).toMatchObject({ empty: 8, over: 0, cost: one * 8, fit: 3 });
    expect(E.fillZones(g, top, 4)).toBe(3);
    expect([0, 1, 2].every((i) => g.main.cells[i] === src)).toBe(true);
    g.energy = 1e9;
    expect(E.fillZones(g, top, 4)).toBe(5);
    expect(g.main.cells.every((c) => c === src)).toBe(true);
    run(g, 0.5);
    close(g.last.fx.energy, base * 9);
    expect(E.fillPlan(g, top, 4)).toMatchObject({ empty: 0, over: 0 });
  });
  it('구역 비우기는 안의 보관함에 든 재료까지 버린다 (돌면서 계속 쌓이니 먼저 비울 수 없다)', () => {
    const g = SCENARIOS.zone2.make();
    run(g, 1);
    expect(g.rt[4]!.store.hydrogen).toBeGreaterThan(0);
    expect(E.remove(g, top, [4])).toBe('stored');
    const e = g.energy, worth = price(g.main.cells[4]!);
    expect(E.remove(g, top, [4], true)).toBeNull();
    expect([g.main.cells[4], g.rt[4], g.energy]).toEqual([null, null, e + worth]);
  });
  it('판 전체 복사는 천체 조립기 칸을 건너뛴다', () => {
    const g = SCENARIOS.star.make();
    expect(E.remove(g, top, [0, 1])).toBeNull();
    expect(E.fillPlan(g, top, 2).cells).toEqual([0, 1]);
  });
  it('좌표와 이름', () => {
    expect([E.coordName(3, 4), E.coordName(10, 37)]).toEqual(['B2', 'H4']);
    const g = SCENARIOS.zone2.make();
    expect(E.zoneName(g, g.main.cells[4]!)).toBe('수소 구역');
    E.modify(g, top, 4, { name: '첫 수소' });
    expect(E.zoneName(g, g.main.cells[4]!)).toBe('첫 수소');
  });
  it('복사 · 붙여넣기는 안쪽 선까지 옮기고 값을 낸다', () => {
    const g = SCENARIOS.auto.make(), p = E.mainPlace(), block = [...AUTO.u, AUTO.e, AUTO.d, AUTO.p, AUTO.h, AUTO.sink];
    const clip = E.copy(g.main, block)!;
    expect(E.paste(g, p, clip, 0, 5)).toBeNull();
    expect(g.energy).toBe(600 - 460);
    close(g.last.fx.energy, 12);
    expect(E.paste(g, p, clip, 0, 9)).toBe('energy');
    expect(E.paste(g, p, clip, 10, 8)).toBe('occupied'); // 판 밖으로 나간다
  });
  it('여럿을 한꺼번에 옮기면 같은 간격으로 가고 선 · 상태가 따라간다. 하나라도 걸리면 그대로', () => {
    const g = SCENARIOS.auto.make(), p = E.mainPlace(), n = g.main.size;
    run(g, 1);
    const list = [...AUTO.u, AUTO.e, AUTO.d, AUTO.p, AUTO.h, AUTO.sink], kinds = list.map((i) => g.main.cells[i]!.kind), wires = g.main.wires.length;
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

describe('장치 한도 (PRD 4.1)', () => {
  const top = E.mainPlace(), inside = (...path: number[]): E.Place => ({ path });
  it('시작 판은 12대. 생성기 · 조립기만 세고, 보관함은 세지 않는다', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('recipe_hydrogen', 'basic_storage', 'quark_queue:1'), energy: 1e4 });
    expect([E.deviceLimit(g, top), E.limitedCount(g.main)]).toEqual([12, 3]);
    const free = g.main.cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
    for (let k = 0; k < 9; k++) expect(E.place(g, top, free[k], { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(E.limitLeft(g, top)).toBe(0);
    expect(E.place(g, top, free[9], { kind: 'manual_up', rot: 0 })).toBe('limit');
    expect(E.place(g, top, free[9], { kind: 'manual_storage', rot: 0 })).toBeNull();
    // 철거하면 다시 놓을 수 있다
    g.levels.click_boost = 1;
    expect(E.remove(g, top, [free[0]])).toBeNull();
    expect(E.place(g, top, free[0], { kind: 'manual_up', rot: 0 })).toBeNull();
  });
  it('공간 확장 1 에서 24, 한도 업그레이드 4레벨로 32 → 40 → 48 → 64', () => {
    expect([0, 1, 2, 3, 4].map((l) => computeStats({ device_limit: l }).device_limit)).toEqual([24, 32, 40, 48, 64]);
    expect(NODE.device_limit.requires.all).toEqual([{ node: 'expand_1', minLevel: 1 }]);
    const g = SCENARIOS.auto.make();
    expect([g.main.size, E.deviceLimit(g, top), E.limitedCount(g.main)]).toEqual([16, 24, 6]);
    g.levels = { ...g.levels, device_limit: 4 }; g.stats = statsOf(g.levels, g.cel.k);
    expect(E.deviceLimit(g, top)).toBe(64);
  });
  it('붙여넣기는 한도를 넘는 만큼 막고, 넘는 수를 알려 준다', () => {
    const g = SCENARIOS.auto.make();
    g.energy = 1e6;
    const clip = E.copy(g.main, [...AUTO.u, AUTO.e, AUTO.d, AUTO.p, AUTO.h, AUTO.sink])!;
    for (const y of [4, 8, 12]) expect(E.paste(g, top, clip, 0, y)).toBeNull();
    expect([E.limitedCount(g.main), E.clipOver(g, top, clip)]).toEqual([24, 6]);
    expect(E.paste(g, top, clip, 8, 0)).toBe('limit');
  });
  it('구역마다 따로 센다. 구역 복사 · 판 전체 복사는 한도와 상관없다. 썸네일 채움은 한도 대비', () => {
    const g = SCENARIOS.zone2.make();
    expect([E.deviceLimit(g, top), E.deviceLimit(g, inside(4)), E.limitedCount(E.gridAt(g, inside(4)))]).toEqual([Infinity, 24, 24]);
    expect(E.place(g, inside(4), 14, { kind: 'gen_up', rot: 0 })).toBe('limit');
    expect(E.place(g, inside(0), 0, { kind: 'gen_up', rot: 0 })).toBeNull();
    expect(E.fillZones(g, top, 4)).toBe(8);
    for (let i = 0; i < 9; i++) expect(E.limitedCount(E.gridAt(g, inside(i)))).toBe(24);
    expect([fillLevel(hydrogenZone(4, 4), 24), fillLevel(hydrogenZone(2, 2), 24), fillLevel(hydrogenZone(1), 24), fillLevel(hydrogenZone(4, 4), 64)]).toEqual([3, 2, 1, 2]);
  });
});

describe('관 (PRD 5.4)', () => {
  const top = E.mainPlace();
  /** 16 × 16 빈 판에 자동 장치 몇 개 */
  const board = () => makeGame({ levels: levelsFor('expand_1', 'assembler', 'storage', 'click_boost', 'recipe_hydrogen'), energy: 1e6 });
  const at = (x: number, y: number) => y * 16 + x;
  it('잇면 자동 경로로 관을 깐다. 관 칸에는 장치를 놓을 수 없고, 관은 장치 한도에 세지 않는다', () => {
    const g = board();
    E.place(g, top, at(1, 1), { kind: 'gen_up', rot: 0 }); E.place(g, top, at(6, 1), { kind: 'storage', rot: 0 });
    expect(E.connect(g, top, at(1, 1), at(6, 1))).toBeNull();
    expect(g.main.wires[0].path).toEqual([at(2, 1), at(3, 1), at(4, 1), at(5, 1)]);
    expect(E.place(g, top, at(3, 1), { kind: 'gen_up', rot: 0 })).toBe('occupied');
    expect(E.limitedCount(g.main)).toBe(1);
    run(g, 2);
    expect(g.rt[at(6, 1)]!.store.up_quark).toBeGreaterThan(0);
  });
  it('맞붙은 출력과 입력은 관 칸 없이 이어진다', () => {
    const g = board();
    E.place(g, top, at(1, 1), { kind: 'gen_up', rot: 0 }); E.place(g, top, at(2, 1), { kind: 'storage', rot: 0 });
    expect(E.connect(g, top, at(1, 1), at(2, 1))).toBeNull();
    expect(g.main.wires[0].path).toEqual([]);
    expect(links(g.main)).toHaveLength(1);
  });
  it('다른 흐름끼리는 직각으로 곧게 지날 때만 한 칸을 함께 쓴다. 꺾는 칸은 지날 수 없다', () => {
    const g = board();
    // 가로 관: (1, 5) → (8, 5) 보관함. 세로 관: (4, 2) → (4, 9) 보관함 (위 입력)
    E.place(g, top, at(1, 5), { kind: 'gen_up', rot: 0 }); E.place(g, top, at(8, 5), { kind: 'storage', rot: 0 });
    E.place(g, top, at(4, 2), { kind: 'gen_down', rot: 1 }); E.place(g, top, at(4, 9), { kind: 'storage', rot: 0, io: ['in', 'out', null, null] });
    expect(E.connect(g, top, at(1, 5), at(8, 5))).toBeNull();
    expect(E.connect(g, top, at(4, 2), at(4, 9))).toBeNull();
    const cross = pipesAt(g.main, at(4, 5));
    expect(cross).toHaveLength(2);
    expect(pipesOf(g.main).ok.size).toBe(2);
    // 손으로 그린 길이 교차 칸에서 꺾으면 이어지지 않는다
    const w = { from: at(4, 2), to: at(4, 9), port: 0 };
    expect(routePipe({ ...g.main, wires: g.main.wires.slice(0, 1) }, w, { prefix: [at(4, 3), at(4, 4), at(4, 5), at(5, 5)] })).toBeNull();
  });
  it('같은 흐름은 칸을 함께 쓴다: 한 출력에서 갈라지고, 한 입력으로 합쳐진다', () => {
    const g = board();
    E.place(g, top, at(1, 1), { kind: 'gen_up', rot: 0 });
    for (const y of [4, 6]) E.place(g, top, at(6, y), { kind: 'storage', rot: 0 });
    expect(E.connect(g, top, at(1, 1), at(6, 4))).toBeNull();
    expect(E.connect(g, top, at(1, 1), at(6, 6))).toBeNull();
    const [a, b] = g.main.wires.map((w) => w.path!);
    expect(a[0]).toBe(at(2, 1)); expect(b[0]).toBe(at(2, 1));
    expect(a.filter((c) => b.includes(c)).length).toBeGreaterThan(1);
    run(g, 4);
    for (const y of [4, 6]) expect(g.rt[at(6, y)]!.store.up_quark).toBeGreaterThan(0);
  });
  it('길이 없으면 잇지 않는다. 막힌 관은 흐르지 않고, 옮겨 길이 생기면 다시 흐른다', () => {
    const g = board();
    E.place(g, top, at(1, 1), { kind: 'gen_up', rot: 0 }); E.place(g, top, at(6, 1), { kind: 'storage', rot: 0 });
    // 출력 앞을 막는다
    E.place(g, top, at(2, 1), { kind: 'gen_up', rot: 0 });
    expect(E.connect(g, top, at(1, 1), at(6, 1))).toBe(E.NO_PATH);
    E.remove(g, top, [at(2, 1)]);
    expect(E.connect(g, top, at(1, 1), at(6, 1))).toBeNull();
    // 받는 장치를 판 구석으로 옮기면 다시 그린다
    expect(E.move(g, top, at(6, 1), at(10, 10))).toBeNull();
    expect(links(g.main)).toHaveLength(1);
    expect(g.main.wires[0].path!.at(-1)).toBe(at(9, 10));
    // 둘러싸서 길을 막으면 관은 경로 없이 남고 흐르지 않는다
    const h = board();
    E.place(h, top, at(1, 1), { kind: 'gen_up', rot: 0 }); E.place(h, top, at(3, 1), { kind: 'storage', rot: 0 });
    E.connect(h, top, at(1, 1), at(3, 1));
    E.place(h, top, at(5, 5), { kind: 'gen_up', rot: 0 });
    for (const [x, y] of [[4, 4], [5, 4], [6, 4], [4, 5], [4, 6], [5, 6], [6, 6]]) E.place(h, top, at(x, y), { kind: 'storage', rot: 0 });
    expect(E.move(h, top, at(3, 1), at(6, 5))).toBeNull();
    expect(h.main.wires[0].path).toBeUndefined();
    expect(links(h.main)).toHaveLength(0);
  });
  it('관 고치기: 고른 칸을 지나게 다시 그린다', () => {
    const g = board();
    E.place(g, top, at(1, 1), { kind: 'gen_up', rot: 0 }); E.place(g, top, at(6, 1), { kind: 'storage', rot: 0 });
    E.connect(g, top, at(1, 1), at(6, 1));
    expect(E.reroute(g, top, g.main.wires[0], at(3, 4))).toBeNull();
    expect(g.main.wires[0].path).toContain(at(3, 4));
    expect(links(g.main)).toHaveLength(1);
  });
  it('회전하면 이어진 관을 다시 그린다', () => {
    const g = board();
    E.place(g, top, at(1, 1), { kind: 'gen_up', rot: 0 }); E.place(g, top, at(6, 1), { kind: 'storage', rot: 0 });
    E.connect(g, top, at(1, 1), at(6, 1));
    E.rotate(g, top, [at(1, 1)]); // 출력이 아래로
    expect(g.main.wires[0].path![0]).toBe(at(1, 2));
    expect(links(g.main)).toHaveLength(1);
  });
  it('낱개는 관 한 칸마다 시간이 든다. 들어서는 간격(처리량)은 그대로다', () => {
    const arrive = (far: number) => {
      const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage'), energy: 100 });
      g.main = { ...g.main, wires: [] };
      const up = 18, box = 18 + far + 1;
      E.place(g, top, box, { kind: 'manual_storage', rot: 0 });
      expect(E.connect(g, top, up, box)).toBeNull();
      g.rt[up]!.queue = ['up_quark'];
      let t = 0;
      while (!(g.rt[box]!.store.up_quark ?? 0) && t < 5) { tick(g, 0.05); t += 0.05; }
      return t;
    };
    close(Math.round(arrive(1) / CELL_TIME), 2); // 관 1칸 + 1
    close(Math.round(arrive(4) / CELL_TIME), 5);
  });
});

describe('천체 목표와 핵자 고르기 (플레이 다듬기)', () => {
  const top = E.mainPlace();
  it('빅뱅 3분: 낱개로 넣은 재료도 유입 속도에 들어가 남은 시간이 나온다', () => {
    const g = SCENARIOS.bigbang.make();
    g.main = { ...g.main, wires: g.main.wires.filter((w) => w.to !== BIG_CEL) };
    refresh(g);
    expect(celEta(g)).toBe(Infinity);
    for (let k = 0; k < 10; k++) { giveItem(g, BIG_CEL, 'proton'); giveItem(g, BIG_CEL, 'neutron'); tick(g, 0.5); }
    const eta = celEta(g);
    expect(Number.isFinite(eta)).toBe(true);
    expect(celGauges(g).every((x) => x.rate > 0)).toBe(true);
  });
  it('출력이 둘로 나뉘어도 자원마다 번갈아 보내서, 번갈아 나오는 양성자 · 중성자가 한 곳으로만 몰리지 않는다', () => {
    for (const first of ['proton', 'neutron'] as const) {
      const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('celestial_assembler', 'quark_queue:1'), energy: 100 });
      E.place(g, top, 45, { kind: 'manual_storage', rot: 0 }); E.connect(g, top, START_CELL, 45);
      E.place(g, top, 29, E.celDevice(g)!); E.connect(g, top, START_CELL, 29);
      const order = first === 'proton' ? ['proton', 'neutron'] : ['neutron', 'proton'];
      for (let k = 0; k < 16; k++) { g.rt[START_CELL]!.queue.push(order[k % 2] as Res); run(g, 1.1); }
      expect(g.cel.got.proton ?? 0, first).toBeGreaterThan(2);
      expect(g.cel.got.neutron ?? 0, first).toBeGreaterThan(2);
    }
  });
  it('남은 재료가 핵자 하나만 필요하고 핵자 조립기가 자동이면 그 핵자로 고르라고 알린다', () => {
    const g = SCENARIOS.bigbang.make();
    expect(handPickHint(g)).toBeNull(); // 양성자 · 중성자 둘 다 남았다
    g.cel.got.neutron = 10;
    expect(handPickHint(g)).toBe('proton');
    E.setHandPick(g, top, START_CELL, 'proton');
    expect(handPickHint(g)).toBeNull(); // 이미 골랐다
    const h = makeGame({ ...SCENARIOS.connect.make(), cel: { k: 1, got: {} } });
    expect(handPickHint(h)).toBe('proton'); // 첫 빛: 수소 = 양성자 + 전자
  });
  it('천체 조립기로 보내는 장치가 보관함에도 이어져 있으면 나뉜다고 알린다. 보관함 선을 끊으면 사라진다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('celestial_assembler', 'quark_queue:1'), energy: 100 });
    E.place(g, top, 29, E.celDevice(g)!); E.connect(g, top, START_CELL, 29);
    expect(celSplit(g)).toBe(false);
    E.place(g, top, 45, { kind: 'manual_storage', rot: 0 }); E.connect(g, top, START_CELL, 45);
    expect(celSplit(g)).toBe(true);
    E.disconnect(g, top, g.main.wires.find((w) => w.to === 45)!);
    expect(celSplit(g)).toBe(false);
  });
  it('막힌 까닭: 조합법을 안 열었으면 그 노드, 열었지만 만드는 곳이 없으면 none, 만들지만 안 들어오면 idle', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('celestial_assembler', 'quark_queue:1'), cel: { k: 1, got: {} } });
    expect(celBlock(g)).toEqual({ res: 'hydrogen', why: 'locked', node: 'recipe_hydrogen' });
    g.levels = levelsFor('celestial_assembler', 'recipe_hydrogen'); refresh(g);
    expect(celBlock(g)).toEqual({ res: 'hydrogen', why: 'none' });
    g.rt[27]!.queue.push('hydrogen');
    expect(celBlock(g)?.why).toBe('idle');
  });
  it('핵자 조립기에서 만들 것을 고르면 그 조합법의 재료만 받고, 남는 쿼크는 생성기에서 기다린다', () => {
    const made = (pick: 'proton' | 'neutron' | null) => {
      const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage') });
      E.setHandPick(g, top, START_CELL, pick);
      g.rt[18]!.queue = Array(6).fill('up_quark'); g.rt[34]!.queue = Array(6).fill('down_quark');
      run(g, 20);
      return { out: g.rt[START_CELL]!.queue, up: g.rt[18]!.queue.length, down: g.rt[34]!.queue.length };
    };
    const p = made('proton');
    expect(new Set(p.out)).toEqual(new Set(['proton']));
    expect(p.out).toHaveLength(3); expect(p.up).toBe(0); expect(p.down).toBeGreaterThan(0);
    const n = made('neutron');
    expect(new Set(n.out)).toEqual(new Set(['neutron']));
    expect(n.out).toHaveLength(3); expect(n.down).toBe(0); expect(n.up).toBeGreaterThan(0);
    expect(made(null).out).toHaveLength(4); // 자동은 오는 대로 섞어 만든다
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
  it('9단 판(칸 3.3 × 10^14)도 한 틱이 가볍다', () => {
    const g = SCENARIOS.depth9.make();
    const t = performance.now();
    run(g, 5);
    expect((performance.now() - t) / 100).toBeLessThan(8);
    close(g.last.fx.made.hydrogen!, 8 * 100 * (3 * 4 * 5 * 6 * 7 * 8 * 9) ** 2 * 1e40);
  });
  it('ending: 태양이 완성된다', () => {
    const g = SCENARIOS.ending.make();
    run(g, 12);
    expect(g.endedAt).not.toBeNull();
  });
  it('망가진 저장은 예외', () => {
    expect(() => deserialize('{}')).toThrow();
    expect(() => deserialize('{"version":1}')).toThrow();
    expect(() => deserialize('{"version":2}')).toThrow();
  });
});

describe('천체 (PRD 11장)', () => {
  const main = E.mainPlace();
  const inside = (...path: number[]): E.Place => ({ path });
  it('보상은 만든 천체 수에서 나온다: 조립 비율 · 원소 에너지 · 공허 상한 해제 · 클릭 가속 시간', () => {
    const lv = levelsFor('auto_click:2');
    expect(statsOf(lv, 0)).toMatchObject({ manual_free: 1, auto_click_auto: 0, assembly_ratio: 1, energy_carbon: 1 });
    expect(statsOf(lv, 4)).toMatchObject({ manual_free: 2, auto_click_auto: 1, assembly_ratio: 2, drawer: 1, energy_carbon: 5, energy_oxygen: 1 });
    expect(statsOf(lv, 7)).toMatchObject({ assembly_ratio: 4, special_zone: 1, starfall: 1, energy_argon: 5, void_free: 0 });
    expect(statsOf(lv, 8).void_free).toBe(1);
    expect(statsOf(lv, 11).auto_click).toBe(statsOf(lv, 10).auto_click * 2);
    expect(statsOf(lv, 13)).toMatchObject({ comet: 1, meteor: 1, comet_time: 20, sun_recipe: 0 });
    expect(statsOf(lv, 14).sun_recipe).toBe(1);
  });
  it('목표량 = 원자 수 × 비율 몫. 14개, 마지막은 태양', () => {
    expect(CELESTIALS).toHaveLength(14);
    expect(CELESTIALS[13].id).toBe('sun');
    expect(celNeed(0)).toEqual({ proton: 70, neutron: 10 });
    close(celNeed(6).magnesium!, 2e29 / 7);
  });
  it('빅뱅 3분: 설계도는 판에 하나, 무료. 낱개를 넣어 완성하면 조립기가 떠나고 보상이 붙는다', () => {
    const g = SCENARIOS.connect.make();
    expect(E.celDevice(g)).toBeNull(); // 해금 전
    g.levels = { ...g.levels, basic_storage: 1, celestial_assembler: 1 };
    const d = E.celDevice(g)!, e = g.energy;
    expect(E.place(g, main, 36, d)).toBeNull();
    expect([g.energy, E.celDevice(g), E.place(g, main, 37, d)]).toEqual([e, null, 'one']);
    expect(acceptsItem(g, 36, 'proton')).toBe(true);
    expect(acceptsItem(g, 36, 'up_quark')).toBe(false);
    g.cel.got = { proton: 70, neutron: 9 };
    expect(acceptsItem(g, 36, 'proton')).toBe(false); // 다 찬 재료는 막힌다
    g.levels.click_boost = 1;
    expect(E.remove(g, main, [36])).toBe('cel'); // 재료가 들어 있으면 철거할 수 없다
    giveItem(g, 36, 'neutron');
    expect([g.cel.k, g.main.cells[36], g.stats.manual_free, g.events.some((x) => x.type === 'celestial')]).toEqual([1, null, 2, true]);
    // 다음 설계도가 나타난다
    expect(E.celDevice(g)).toMatchObject({ kind: 'celestial' });
  });
  it('빅뱅 3분 뒤에는 업 · 다운쿼크 수동 생성기가 종류마다 2대까지 무료', () => {
    const g = SCENARIOS.generators.make();
    expect(E.isFree(g, main, { kind: 'manual_up', rot: 0 })).toBe(false); // 판에 이미 1대
    g.cel = { k: 1, got: {} }; g.stats = statsOf(g.levels, 1);
    expect(E.isFree(g, main, { kind: 'manual_up', rot: 0 })).toBe(true);
    expect(E.isFree(g, main, { kind: 'manual_assembler', rot: 0 })).toBe(false);
  });
  it('칸 크기 조립기는 크기만큼 칸을 차지하고, 덮인 칸에는 놓을 수 없다. 옮길 수 있고 선은 그 밑으로 다니지 않는다', () => {
    const g = makeGame({ levels: levelsFor('expand_1', 'celestial_assembler', 'assembler', 'recipe_hydrogen', 'click_boost'), energy: 1e6, cel: { k: 4, got: {} } }), d = E.celDevice(g)!;
    expect(d.span).toBe(3);
    expect(E.place(g, main, 14, d)).toBe('occupied'); // 판 밖으로 나간다
    expect(E.place(g, main, 51, d)).toBeNull();
    expect(E.place(g, main, 68, { kind: 'gen_up', rot: 0 })).toBe('occupied');
    expect(E.place(g, main, 54, { kind: 'assembler', rot: 0, recipe: 'hydrogen' })).toBeNull();
    expect(E.move(g, main, 68, 0)).toBeNull(); // 덮인 칸을 눌러 옮겨도 조립기째로
    expect([g.main.cells[0]?.span, g.main.cells[51]]).toEqual([3, null]);
    expect(E.connect(g, main, 54, 0)).toBeNull();
    const path = route(g.main, g.main.wires[0]);
    // 끝점(포트 바로 안쪽)을 빼면 조립기 밑을 지나지 않는다
    expect(path.slice(0, -1).every((q) => !(q.x > 0.01 && q.x < 2.99 && q.y > 0.01 && q.y < 2.99))).toBe(true);
    // 구역 크기 천체는 칸 화면에 놓을 수 없다
    g.cel = { k: 7, got: {} };
    expect(E.fitFail(g, main, { kind: 'celestial', rot: 0 })).toBe('tier');
  });
  it('입력 하나에 여러 재료가 섞여 들어오고, 한 재료가 다 차도 다른 재료는 계속 들어온다 (보관함 출력 포트마다 자원 하나)', () => {
    const g = SCENARIOS.storage.make();
    run(g, 0.05);
    expect(Object.keys(g.last.fx.cel).sort()).toEqual(['magnesium', 'oxygen', 'silicon']);
    const need = celNeed(6);
    g.cel.got.oxygen = need.oxygen; refresh(g);
    const mg = g.cel.got.magnesium!;
    run(g, 0.05);
    expect(g.cel.got.oxygen).toBe(need.oxygen);
    expect(g.cel.got.magnesium!).toBeGreaterThan(mg);
    expect(g.last.links.filter((l) => l.res === 'oxygen')[0].flow).toBe(0);
  });
  it('보관함 포트: 입력 · 출력 · 없음을 고르고, 선이 이어진 포트는 바꾸지 않는다', () => {
    const g = SCENARIOS.storage.make(), box = 34; // 16 × 16 의 (2, 2)
    expect(E.setIo(g, main, box, 1, 'in')).toBe('선을 끊어야 바꾼다');
    expect(E.setIo(g, main, box, 0, null)).toBeNull();
    expect(ioOf(g.main.cells[box]!)).toEqual([null, 'out', 'out', 'out']);
    E.rotate(g, main, [box]);
    expect(ioOf(g.main.cells[box]!)).toEqual(['out', null, 'out', 'out']);
    expect(links(g.main).filter((l) => l.from === box).map((l) => l.out).sort()).toEqual([0, 2, 3]);
  });
  it('천체 조립기가 든 구역을 복사하면 그 자리는 빈칸, 판 전체 복사는 그 칸을 건너뛴다. 판에 둘이 되는 길이 없다', () => {
    const g = SCENARIOS.halley.make(), top = E.mainPlace();
    expect(E.fillPlan(g, top, 0).cells).not.toContain(5);
    expect(E.pasteZone(g, top, 5, g.main.cells[0]!)).toBe('occupied');
    // 1단 구역 안에 둔 칸 크기 조립기
    const b = new Builder(10, 1); b.add({ kind: 'gen_up' }, 0); b.add({ kind: 'celestial', span: 2 }, 22);
    const h = SCENARIOS.zone2.make();
    h.levels.celestial_assembler = 1; h.cel = { k: 2, got: {} };
    h.main = { ...h.main, cells: h.main.cells.map((c, i) => (i === 0 ? zone(b.design()) : c)) };
    expect(findCel(h)).toEqual({ path: [0], cell: 22 });
    expect(E.pasteZone(h, top, 1, h.main.cells[0]!)).toBeNull();
    expect(E.fillZones(h, top, 0)).toBeGreaterThan(0);
    const count = (d: Design): number => d.cells.reduce((n, c) => n + (c?.kind === 'celestial' ? 1 : c?.design ? count(c.design) : 0), 0);
    expect(h.main.cells.reduce((n, c) => n + (c?.design ? count(c.design) : 0), 0)).toBe(1);
    expect(E.copy(b.design(), [0, 22])!.cells).toHaveLength(1);
  });
  it('특화 구역: 생성기 한 종류만 둔 1단 구역은 생성기 생산량이 두 배, 조립기를 놓으면 바로 사라진다', () => {
    const b = new Builder(10, 1);
    const u = b.many('gen_up', 3); b.wire(u, RESULT, 0);
    const on = env({ special_zone: 1 });
    expect(analyze(b.design(), on).modes[0].out).toBe(6);
    expect(analyze(b.design(), env()).modes[0].out).toBe(3);
    b.add({ kind: 'storage' });
    expect(analyze(b.design(), on).modes[0].out).toBe(6);
    b.add({ kind: 'assembler', recipe: 'proton' });
    expect(analyze(b.design(), on).modes[0].out).toBe(3);
  });
  it('공허주머니 상한 해제: 구역 안에서도 꺼낸 만큼 흐른다', () => {
    const b = new Builder(10, 1);
    b.add({ kind: 'void_out', res: 'helium' }, 0); b.wire([0], RESULT, 0);
    const free = statsOf({}, 8);
    expect(free.void_free).toBe(1);
    const a = analyze(b.design(), env({ void_io_speed: free.void_io_speed, void_capacity: free.void_capacity }));
    expect(a.modes[0].out).toBeGreaterThan(1e80);
  });
  it('별똥별은 판 전체 생산 10초치, 혜성은 76초마다 지나가 누르면 판 전체가 가속된다. 가속 중의 별똥별은 가속 전 생산량', () => {
    const g = SCENARIOS.sky.make();
    run(g, 2.1);
    const star = g.sky.objs.find((o) => o.kind === 'star')!;
    expect(star).toBeTruthy();
    const e = g.energy, rate = g.last.fx.energy;
    const got = catchSky(g, star.id)!;
    const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 4);
    close(got.energy, rate * 10);
    near(g.energy - e, rate * 10);
    run(g, 3);
    const comet = g.sky.objs.find((o) => o.kind === 'comet')!;
    expect(g.sky.comet).toBeCloseTo(76 - (g.time - 5), 1);
    catchSky(g, comet.id);
    expect(g.sky.boost).toBe(g.stats.comet_time);
    run(g, 0.5);
    near(g.last.fx.energy, rate * g.stats.auto_click_mult);
    // 이미 클릭 가속이 걸린 장치도 배율은 한 번만
    expect(surgeOf(g, 0)).toBe(1);
    g.sky.objs.push({ id: 999, kind: 'star', age: 0, life: 6, x: 0.5, y: 0.5 });
    near(catchSky(g, 999)!.energy, rate * 10);
    // 유성우: 혜성이 지나간 직후 별똥별 다섯
    run(g, 8.5);
    expect(g.sky.shower + g.sky.objs.filter((o) => o.kind === 'star').length).toBeGreaterThanOrEqual(4);
  });
  it('저장하고 불러와도 지금 목표 · 게이지 · 보상 · 혜성까지 남은 시간이 그대로다', () => {
    const g = SCENARIOS.halley.make();
    g.sky = { ...g.sky, comet: 33.5, star: 12 };
    g.drawer = [{ name: '수소', design: hydrogenZone(2) }];
    const back = deserialize(serialize(g));
    expect([back.cel, back.sky.comet, back.sky.star, back.stats.assembly_ratio, back.drawer[0].design]).toEqual([g.cel, 33.5, 12, 4, hydrogenZone(2)]);
    expect(findCel(back)).toEqual({ path: [], cell: 5 });
  });
  it('목성 전에는 태양 설계도가 없다. 태양을 채우면 엔딩, 그 뒤 태양 조합법으로 태양을 자원으로 만든다', () => {
    expect(SCENARIOS.depth9.make().cel.k).toBe(13);
    const g = SCENARIOS.ending.make();
    expect(canRecipe(g, 'sun')).toBe(false);
    run(g, 11, 0.5);
    expect(g.endedAt).not.toBeNull();
    expect([g.cel.k, findCel(g), canRecipe(g, 'sun')]).toEqual([14, null, true]);
    expect(E.celDevice(g)).toBeNull();
  });
  it('천체를 미뤄도 공간 확장 · 업그레이드는 막히지 않는다 (천체는 어느 노드의 선행도 아니다)', () => {
    for (const n of NODES) for (const r of n.requires.all) expect(r.node).not.toBe('celestial_assembler');
    expect(NODE.star_assembler).toBeUndefined();
  });
  it('구역 크기 천체 조립기는 (N+1)단 화면의 빈 칸에만 놓는다', () => {
    const g = SCENARIOS.zone3.make();
    g.levels.celestial_assembler = 1; g.cel = { k: 8, got: {} }; // 핼리: 2단 구역 크기 → 3단 화면
    const d = E.celDevice(g)!;
    expect(E.fitFail(g, inside(0), d)).toBe('tier');
    E.remove(g, main, [3], true);
    expect(E.place(g, main, 3, d)).toBeNull();
    expect(findCel(g)).toEqual({ path: [], cell: 3 });
  });
});

describe('다음 목표', () => {
  it('재료가 모자라고 들어오지도 않는 노드에 묶이지 않는다 (depth9 · depth6)', () => {
    for (const k of ['depth9', 'depth6']) {
      const g = SCENARIOS[k].make();
      g.levels.celestial_assembler = 1;
      tick(g, 1);
      const id = nextGoal(g)!;
      expect(id).toBeTruthy();
      const fx = g.last.fx;
      for (const c of nextCost(g.levels, NODE[id])!) {
        if (c.res === 'energy' || c.res === 'any_nucleon') continue;
        expect(have(g, c.res) >= c.amount || (fx.stored[c.res] ?? 0) + (fx.voidIn[c.res] ?? 0) > 0).toBe(true);
      }
      expect(id).not.toBe('energy_nucleon');
    }
  });
  it('조건에 맞는 노드가 없으면 가장 싼 노드로 돌아간다', () => {
    const g = newGame();
    expect(nextGoal(g)).toBe('manual_quark_generator');
  });
});
