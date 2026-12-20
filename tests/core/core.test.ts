import { readFileSync, readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { analyze, evaluate, type Env } from '../../src/core/analysis';
import { BASE_STATS, stageDim, zoneDim, ELEMENTS, MADE, chainEnergy, energyOf, isManualGen, type Kind, type Res, type Stats } from '../../src/core/data';
import { HEX_R, cellCount, cubeDist, dimCount, dimH, dimW, inBoard, boardH, clickDisk, boardW, cellAt, center, flower, fromCube, hexRoute, neighbor, sideMid, toCube } from '../../src/core/hex';
import { DISCOVERIES, discoveryLines, recipeLine } from '../../src/core/discoveries';
import { RESULT, dimOf, midCell, inPorts, ioOf, links, midIndex, outPorts, outSide, portPoint, portSide, price, resultId, supplyId, wireLength, wireRoute, type Design, type Device } from '../../src/core/design';
import { CELESTIALS, celNeed } from '../../src/core/celestial';
import { fmt, parseEnergy } from '../../src/core/format';
import { START_CELL, JAM_MAX, applyLevels, setEnergy, acceptsItem, celBlock, celEta, celGauges, celJam, celSplit, celSplitLinks, handPickHint, boost, buyNode, canRecipe, catchSky, findCel, giveItem, have, nextGoal, makeTime, pending, dropLoose, emptyStore, gridAtPath, makeGame, newGame, nodeState, pressCells, pressZone, refresh, surgeMultAt, surgeWhole, startMaking, statsOf, storeTotal, surgeOf, tick, type Game } from '../../src/core/game';
import * as E from '../../src/core/edit';
import { deserialize, serialize } from '../../src/core/save';
import { share } from '../../src/core/solver';
import { NODE, NODES, computeStats, nextCost, validateTree, type TreeData } from '../../src/core/tree';
import { fillLevel, flowItems, FLOW_CAP } from '../../src/ui/scene';
import { guide } from '../../src/ui/guide';
import type { Store } from '../../src/app/store';
import { AUTO, BIG_CEL, Builder, HAND_DOWN, HAND_UP, SCENARIOS, hydrogenZone, levelsFor, stack, zone } from '../../src/app/scenarios';

/** 2단 ~ 9단 구역 판의 구역 수를 모두 곱한 것 (한 변 t 육각: 7 · 19 · 37 · … · 217, B124) */
const PROD = [2, 3, 4, 5, 6, 7, 8, 9].reduce((k, t) => k * cellCount(zoneDim(t)), 1);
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
    expect(NODES).toHaveLength(55);
    const bad = structuredClone({ nodes: NODES, resources: [], stats: [] }) as TreeData;
    bad.nodes[1].requires.all[0].node = 'nope';
    bad.nodes[2].cost[0].values.push(1);
    bad.nodes[3].cost[0].resource = 'gold';
    expect(validateTree(bad)).toHaveLength(3);
  });
  it('업그레이드 수치', () => {
    const s = computeStats({ click_boost: 1, quark_queue: 4, quark_queue_v2: 2, quark_production_v1: 5, void_io_speed: 4, void_capacity: 3, quark_production: 30 });
    expect(s).toMatchObject({ output_queue: 20, click_boost: 0.2, make_queue: 15, manual_quark_time: 0.5, carry_rate: 1, void_io_speed: 32, void_capacity: 1e6, assembly_ratio: 1 });
    close(s.quark_production, 1e30);
  });
});

describe('숫자 표기', () => {
  it.each([[12800, 'sci', '12,800'], [1e57, 'sci', '1.00e57'], [6.8e18, 'sci', '6.80e18'], [1.2e20, 'eng', '120e18'], [12.3e54, 'eng', '12.3e54'],
    [1e57, 'kor', '10아승기'], [6.8e18, 'kor', '680경'], [0.5, 'sci', '0.5'], [999999, 'kor', '999,999'],
    [1.2e6, 'sci', '1,200,000'], [9999999999, 'sci', '9,999,999,999'], [9999999999, 'kor', '9,999,999,999'], [1e10, 'sci', '1.00e10'], [1e10, 'eng', '10.0e9'], [1e10, 'kor', '100억']] as const)('%d %s', (x, n, s) => expect(fmt(x, n)).toBe(s));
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
  it('9단: 1단 산출 × 하위 구역 수의 곱 (7 · 19 · 37 · … · 217), 비용도 겹침마다 재귀로', () => {
    let d = hydrogenZone(5);
    for (let t = 2; t <= 9; t++) d = stack(d);
    expect(d.tier).toBe(9);
    expect([2, 3, 9].map((t) => cellCount(zoneDim(t)))).toEqual([7, 19, 217]);
    const k = PROD, t = performance.now();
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
  // 8 × 6 시작 판: 핵자 조립기가 가운데(19), 업쿼크 생성기는 왼쪽 위(10), 다운쿼크 생성기는 왼쪽 아래(26)
  const ASM = START_CELL, p = E.mainPlace();
  const feed = (g: Game, res: string) => { const l = g.loose.find((x) => x.res === res)!, c = center(8, ASM); return dropLoose(g, l, c.x, c.y); };
  const make = (g: Game, ...q: string[]) => { for (const r of q) expect(feed(g, r)).toBe(true); run(g, 1.2); };
  const P = ['up_quark', 'up_quark', 'down_quark'], N = ['up_quark', 'down_quark', 'down_quark'];
  const left = (g: Game) => ['up_quark', 'down_quark'].map((r) => g.loose.filter((l) => l.res === r).length);
  const five = () => { const g = newGame(); make(g, ...P); make(g, ...N); for (let i = 0; i < 3; i++) make(g, ...P); return g; };
  const ready = () => {
    const g = five();
    expect(buyNode(g, 'manual_quark_generator')).toBe(true);
    E.place(g, p, 10, { kind: 'manual_up', rot: 0 }); E.place(g, p, 26, { kind: 'manual_down', rot: 0 });
    return g;
  };
  it('양성자 → 중성자 → 자유 조립으로 5 E. 첫 해금은 하나뿐이고, 사면 남은 쿼크가 사라진다', () => {
    const g = newGame();
    expect(left(g)).toEqual([2, 1]);
    expect(NODES.filter((n) => nodeState(g, n.id) !== 'locked').map((n) => n.id)).toEqual(['manual_quark_generator']);
    expect(E.place(g, p, 1, { kind: 'manual_up', rot: 0 })).toBe('locked');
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
      for (const l of g.loose) { expect(l.x > 0 && l.y > 0 && l.x < boardW(8) && l.y < boardH(8)).toBe(true); expect(cellAt(8, l)).not.toBe(ASM); }
    }
  });
  it('한 번 놓아 본 장치는 철거해도 다시 놓으라는 안내가 나오지 않는다. 저장해도 기억한다', () => {
    const g = ready(), at = (h: Game) => guide({ game: h, view: [], screen: null, placing: null, mode: null, sel: [] } as unknown as Store);
    expect(g.built).toEqual(expect.arrayContaining(['manual_assembler', 'manual_up', 'manual_down']));
    expect(at(g)?.text).not.toContain('판에 놓기');
    g.levels.click_boost = 1; g.levels.quark_queue = 1; g.levels.basic_storage = 1;
    expect(E.remove(g, p, [10])).toBeNull();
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
    // 확장 전에는 무료 1대뿐이다
    expect(E.place(g, p, 1, { kind: 'manual_up', rot: 0 })).toBe('buyQuark');
    expect(E.place(g, p, 1, { kind: 'manual_assembler', rot: 0 })).toBe('buyAsm');
    // 수동 쿼크 생성기 확장: 1대 더 무료, 그다음은 20 E
    g.levels = { ...g.levels, manual_quark_expand: 1 }; g.stats = statsOf(g.levels, 0);
    expect(E.place(g, p, 1, { kind: 'manual_up', rot: 0 })).toBeNull();
    expect(E.place(g, p, 2, { kind: 'manual_up', rot: 0 })).toBe('energy');
    g.energy = 20;
    expect(E.place(g, p, 2, { kind: 'manual_up', rot: 0 })).toBeNull();
    expect(g.energy).toBe(0);
    expect(E.connect(g, p, 10, ASM)).toBeNull();
    expect(E.remove(g, p, [ASM])).toBe('locked');
    expect(E.move(g, p, ASM, 21)).toBeNull();
    expect(g.main.cells[21]?.kind).toBe('manual_assembler');
    expect(g.rt[21]!.queue).toHaveLength(5);
    expect(g.main.wires[0]).toMatchObject({ from: 10, to: 21 });
    expect(E.move(g, p, 21, 10)).toBe('occupied');
  });
  it('전자 수동 생성기도 첫 1대 무료', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), energy: 100 });
    expect(E.place(g, p, 33, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(g.energy).toBe(100);
    expect(E.place(g, p, 34, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(g.energy).toBe(80);
  });
  it('기초 보관함은 양성자 · 중성자 10개로 산다. 첫 1대는 무료이고 생성기 · 조립기에서 받는다', () => {
    const g = ready();
    for (let i = 0; i < 12; i++) { startMaking(g, 10); startMaking(g, 26); run(g, 1.1); }
    expect(nodeState(g, 'basic_storage')).toBe('poor'); // 쿼크는 세지 않는다
    g.rt[ASM]!.queue.push('neutron', 'neutron', 'neutron', 'proton', 'proton', 'proton');
    g.rt[10]!.queue = []; g.rt[26]!.queue = [];
    expect(buyNode(g, 'basic_storage')).toBe(true);
    expect(g.rt[ASM]!.queue).toHaveLength(1);
    expect(g.energy).toBe(0);
    g.rt[ASM]!.queue = Array(5).fill('proton');
    expect(E.place(g, p, 37, { kind: 'manual_storage', rot: 0 })).toBeNull();
    for (const f of [10, 26, ASM]) expect(E.connect(g, p, f, 37), `${f}`).toBeNull();
    startMaking(g, 10); startMaking(g, 26); run(g, 10);
    expect(g.rt[37]!.store).toEqual({ up_quark: 1, down_quark: 1, proton: 5 });
    // 보관함에서 조립기로 되돌려 쓸 수도 있다
    g.rt[37]!.store = { up_quark: 2, down_quark: 1 };
    // 선 하나는 한 종류만 나르니 입력마다 따로 잇는다
    expect(E.connect(g, p, 37, ASM)).toBeNull();
    run(g, 6);
    expect([g.energy, g.rt[37]!.store]).toEqual([0, { down_quark: 1 }]);
    expect(E.connect(g, p, 37, ASM)).toBeNull();
    run(g, 6);
    expect(g.energy).toBe(1);
    expect(new Set(g.main.wires.filter((w) => w.from === 37).map((w) => w.port)).size).toBe(2);
    E.disconnect(g, p, g.main.wires.find((w) => w.from === 37)!);
    expect(g.main.wires.filter((w) => w.from === 37)).toHaveLength(1);
    expect(Object.keys(g.rt[ASM]!.lock)).toHaveLength(1);
  });
  /** 왼쪽 줄에 한 칸씩 띄워 업 2 · 다운 2 (1 · 17 · 33 · 41), 가운데 조립기 */
  const UPS = [1, 17], DOWNS = [33, 41];
  const column = () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue', 'manual_quark_expand'), energy: 1000 });
    g.main = { ...g.main, wires: [] };
    E.remove(g, p, [10, 26]);
    [...UPS, ...DOWNS].forEach((c, i) => E.place(g, p, c, { kind: i < 2 ? 'manual_up' : 'manual_down', rot: 0 }));
    return g;
  };
  const portsOf = (g: Game) => Object.fromEntries(g.main.wires.map((w) => [w.from, w.port]));
  it('입력 하나는 먼저 이은 종류가 차지한다', () => {
    const g = column();
    for (const c of [17, 1, 33, 41]) expect(E.connect(g, p, c, ASM, 2), `${c}`).toBeNull(); // 모두 왼쪽 입력을 겨눈다
    const w = portsOf(g);
    expect([w[17], w[1]]).toEqual([2, 2]);
    expect(w[33]).toBe(w[41]);
    expect(w[33]).not.toBe(2);
    // 세 입력이 다 차면 다른 종류는 이을 수 없다
    const h = column();
    for (const [c, port] of [[17, 2], [1, 0], [33, 1]]) expect(E.connect(h, p, c, ASM, port), `${c}`).toBeNull();
    expect(h.main.wires.map((x) => x.port).sort()).toEqual([0, 1, 2]);
    h.levels = levelsFor('recipe_hydrogen'); E.place(h, p, 5, { kind: 'manual_electron', rot: 0 });
    expect(E.connect(h, p, 5, ASM)).toContain('같은 종류만');
  });
  it('핵자 조립기는 종류마다 6개까지 더 받아 두고, 조립 칸이 비면 올린다', () => {
    const g = column();
    for (const c of [17, 33]) { expect(E.connect(g, p, c, ASM)).toBeNull(); g.rt[c]!.queue = Array(12).fill(c === 17 ? 'up_quark' : 'down_quark'); }
    g.rt[33]!.queue = [];
    run(g, 15);
    // 남는 업쿼크 넷 가운데 셋은 선을 타고 가 입구 앞에 줄을 서고, 하나는 생성기에서 기다린다
    const jam = g.flights.filter((f) => f.from === 17 && f.jam);
    expect([g.rt[ASM]!.slots.length, g.rt[ASM]!.stock.length, jam.length, g.rt[17]!.queue.length]).toEqual([2, 6, JAM_MAX, 1]);
    expect(jam.every((f) => f.t < 1)).toBe(true);
    expect(new Set(jam.map((f) => f.t.toFixed(3))).size).toBe(JAM_MAX); // 한 줄로 늘어선다
    g.rt[33]!.queue = Array(4).fill('down_quark'); // 업쿼크가 가득해도 다운쿼크 자리는 따로 있다
    run(g, 12);
    expect(g.energy - 1000).toBe(4); // 생성기 넷은 확장까지 무료
    expect(deserialize(serialize(g)).rt[ASM]!.stock).toEqual(g.rt[ASM]!.stock);
  });
  it('생성기 · 핵자 조립기는 살수록 오르고, 철거하면 마지막 값부터 돌려받고, 장치 가격 고정 뒤에는 오르지 않는다', () => {
    const g = column();
    g.energy = 10000; g.levels = { ...g.levels, manual_quark_expand: 1, hand_assembler_expand: 1, recipe_hydrogen: 1, auto_generators: 1, device_limit: 1 }; applyLevels(g);
    // 서로 붙지 않은 빈칸
    const empty = g.main.cells.map((_, i) => i).filter((i) => !g.main.cells[i] && i % 2 === 0 && Math.floor(i / g.main.size) % 2 === 0);
    const at = empty.slice(0, 4), [g1, g2, e5] = empty.slice(4);
    const pay = (c: number, kind: Kind) => { const e = g.energy; expect(E.place(g, p, c, { kind, rot: 0 } as never)).toBeNull(); return e - g.energy; };
    // 전자: 처음 하나는 무료, 그다음 20 · 30 · 40
    expect([pay(at[0], 'manual_electron'), pay(at[1], 'manual_electron'), pay(at[2], 'manual_electron'), pay(at[3], 'manual_electron')]).toEqual([0, 20, 30, 40]);
    // 업쿼크는 종류마다 따로 센다 — 판의 업쿼크 생성기 넷은 무료(확장 노드)거나 산 것
    expect(E.placeCost(g, p, { kind: 'gen_up', rot: 0 })).toBe(50);
    expect(pay(g1, 'gen_up')).toBe(50); expect(pay(g2, 'gen_up')).toBe(65);
    const e = g.energy;
    expect(E.refundAll(g, p, [at[3], at[2]])).toBe(70);
    expect(E.remove(g, p, [at[3]])).toBeNull(); expect(g.energy - e).toBe(40);
    expect(E.placeCost(g, p, { kind: 'manual_electron', rot: 0 })).toBe(40);
    // 장치 가격 고정: 지금 값에서 멈춘다
    g.levels = { ...g.levels }; expect(buyNode(g, 'price_lock')).toBe(true);
    expect(pay(at[3], 'manual_electron')).toBe(40); expect(pay(e5, 'manual_electron')).toBe(40);
    expect(E.placeCost(g, p, { kind: 'gen_up', rot: 0 })).toBe(80);
    expect(deserialize(serialize(g)).priceLock).toEqual(g.priceLock);
  });
  it('자동 장치의 선에는 흐름만큼 낱개가 타고 가고, FLOW_CAP 부터는 같다 · 수동 장치의 선은 그리지 않는다', () => {
    const g = SCENARIOS.auto.make(), auto = g.last.links.filter((l) => l.res && l.flow > 0);
    expect(auto.length).toBeGreaterThan(0);
    const count = (k: number) => flowItems(g.main, g.last.links.map((l) => ({ ...l, flow: l.flow * k })), 0, 0, true, new Set()).length;
    expect(count(1)).toBeGreaterThan(0);
    expect(count(4)).toBeGreaterThan(count(1));
    expect(count(FLOW_CAP * 100)).toBe(count(FLOW_CAP * 1e30));
    const hand = SCENARIOS.generators.make();
    expect(flowItems(hand.main, hand.last.links.map((l) => ({ ...l, flow: 5, res: 'up_quark' as const })), 0, 0, true, new Set())).toHaveLength(0);
  });
  it('조립기가 꽉 차면 쿼크는 선을 타고 가 입구 앞에 줄을 서고, 자리가 나면 먼저 온 것부터 들어간다', () => {
    const g = column();
    expect(E.connect(g, p, 17, ASM)).toBeNull();
    g.rt[17]!.queue = Array(12).fill('up_quark');
    run(g, 15);
    const first = g.flights.find((f) => f.jam)!;
    expect(g.flights.filter((f) => f.jam)).toHaveLength(JAM_MAX);
    g.rt[ASM]!.stock = []; // 자리가 난다
    run(g, 8);
    expect(g.flights.includes(first)).toBe(false);
    // 줄 선 셋과 생성기에 남은 하나가 모두 들어갔다
    expect([g.flights.length, g.rt[17]!.queue.length, g.rt[ASM]!.stock.length]).toEqual([0, 0, 4]);
  });
  it('한 칸에는 20개까지. 모두 가득 차도 핵자가 10개 넘으니 막히지 않는다', () => {
    const g = ready();
    E.connect(g, p, 10, ASM); E.connect(g, p, 26, ASM);
    for (let i = 0; i < 4000; i++) { startMaking(g, 10); startMaking(g, 26); tick(g, 0.1); }
    expect([10, 26, ASM].map((c) => g.rt[c]!.queue.length)).toEqual([20, 20, 20]);
    expect(startMaking(g, 10)).toBe(false);
    expect(nodeState(g, 'basic_storage')).toBe('ready');
  });
  it('클릭 강화: 1레벨은 0.2초씩, 0.1초에 한 번만', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage') });
    startMaking(g, 10);
    expect(boost(g, 10)).toBe(false);
    g.energy = 10; buyNode(g, 'click_boost');
    expect([boost(g, 10), boost(g, 10)]).toEqual([true, false]);
    expect(g.rt[10]!.making).toBeCloseTo(0.2);
    tick(g, 0.1);
    expect(boost(g, 10)).toBe(true);
    expect(g.rt[10]!.making).toBeCloseTo(0.5);
    g.clickWait = 0;
    expect(boost(g, ASM)).toBe(false);
  });
  it('생산 대기: 생성기는 예약 수, 핵자 조립기는 만드는 중 + 지금 재료로 더 만들 수 있는 수', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue:2') });
    g.main = { ...g.main, wires: [] };
    expect(pending(g, 10)).toMatchObject({ progress: -1, wait: 0, full: false });
    startMaking(g, 10);
    expect(pending(g, 10)).toMatchObject({ progress: 0, wait: 2, full: true });
    run(g, 1.05);
    expect(pending(g, 10)).toMatchObject({ wait: 1, full: false });
    expect(pending(g, 10)!.progress).toBeGreaterThan(0);
    const a = g.rt[ASM]!;
    a.slots = ['up_quark', 'up_quark']; a.stock = ['down_quark', 'up_quark', 'down_quark', 'down_quark', 'up_quark'];
    expect(pending(g, ASM)!.wait).toBe(2);
    expect(pending(g, 1)).toBeNull();
  });
  it('쿼크 대기열 증가: 한 번 눌러 2개를 만든다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_queue:1') });
    g.main = { ...g.main, wires: [] };
    startMaking(g, 10); run(g, 3);
    expect(g.rt[10]!.queue).toHaveLength(2);
  });
  it('수동 쿼크 생성 속도: 업 · 다운쿼크 생성기만 빨라진다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('quark_production_v1') });
    expect(makeTime(g, 'manual_up')).toBeCloseTo(0.5);
    expect(makeTime(g, 'manual_electron')).toBe(1);
    expect(makeTime(g, 'manual_assembler')).toBe(1);
    g.main = { ...g.main, wires: [] };
    startMaking(g, 10); run(g, 2.1);
    expect(g.rt[10]!.queue.length).toBe(4);
  });
  it('자동 생성기 → 핵자 조립기 → 기초 보관함', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('assembler'), energy: 1000 });
    for (const [c, kind] of [[1, 'gen_up'], [33, 'gen_down']] as const) { expect(E.place(g, p, c, { kind, rot: 0 })).toBeNull(); expect(E.connect(g, p, c, ASM), `${c}`).toBeNull(); }
    E.place(g, p, 5, { kind: 'gen_up', rot: 0 }); E.place(g, p, 37, { kind: 'manual_storage', rot: 0 });
    expect(E.connect(g, p, ASM, 37)).toBeNull(); expect(E.connect(g, p, 5, 37)).toBeNull();
    run(g, 60);
    const total = Object.values(g.rt[37]!.store).reduce((a, x) => a + x, 0);
    expect(g.rt[37]!.store.up_quark).toBeGreaterThan(10);
    expect((g.rt[37]!.store.proton ?? 0) + (g.rt[37]!.store.neutron ?? 0)).toBeGreaterThan(5);
    expect(total).toBeLessThanOrEqual(1000.001);
  });
  it('클릭 강화는 레벨당 0.2초, 5레벨에 1초', () => {
    expect(computeStats({ click_boost: 1 }).click_boost).toBeCloseTo(0.2);
    expect(computeStats({ click_boost: 5 }).click_boost).toBeCloseTo(1);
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
      E.place(g, p, 33, { kind: 'gen_up', rot: 0 }); E.place(g, p, 36, { kind: 'manual_storage', rot: 0 });
      E.connect(g, p, 33, 36);
      run(g, 1);
      g.clickWait = 0;
      return g;
    };
    const got = (g: Game, sec: number) => { const b = g.rt[36]!.store.up_quark ?? 0; run(g, sec); return (g.rt[36]!.store.up_quark ?? 0) - b; };
    expect(boost(make([]), 33)).toBe(false); // 클릭 강화만으로는 자동 장치가 빨라지지 않는다
    const g = make(['auto_click:1']);
    expect(boost(g, 33)).toBe(true);
    expect(boost(g, 33)).toBe(false); // 0.1초 쿨타임
    expect(got(g, 5)).toBeCloseTo(10, 0); // 5초 동안 2배
    expect(got(g, 2)).toBeCloseTo(2, 0);
    g.clickWait = 0;
    expect(boost(g, 36)).toBe(false); // 받기만 하는 장치는 아니다
    const h = make(['auto_click:12', 'auto_click_mult:8']);
    expect([h.stats.auto_click, h.stats.auto_click_mult]).toEqual([60, 10]);
    boost(h, 33);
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
  it('클릭 범위 강화: 누른 칸 둘레 육각 범위의 장치가 함께 눌린다', () => {
    expect(NODE.click_boost_auto).toBeUndefined(); // 클릭 강화 자동화는 없앴다
    expect([NODE.click_range.maxLevel, computeStats({}).click_range, computeStats({ click_range: 1 }).click_range]).toEqual([1, 1, 2]);
    // 첫 빛 보상 +1: 노드와 둘 다 있어야 두 겹
    expect([statsOf({}, 2).click_range, statsOf({ click_range: 1 }, 1).click_range, statsOf({ click_range: 1 }, 2).click_range]).toEqual([2, 2, 3]);
    expect(clickDisk(8, 18, 0)).toEqual([18]);
    // 한 겹: 그 칸과 둘레 6칸 (육각 이웃)
    const one = clickDisk(8, 18, 1);
    expect(one).toEqual([18, ...[0, 1, 2, 3, 4, 5].map((s) => neighbor(8, 18, s))].sort((a, b) => a - b));
    expect(one).toHaveLength(7);
    expect(clickDisk(8, 27, 2)).toHaveLength(19); // 두 겹
    expect(clickDisk(8, 0, 1)).toEqual([0, 1, 8]); // 판 밖은 뺀다
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('click_boost:1', 'click_range'), energy: 0, cel: { k: 2, got: {} } });
    g.main = { ...g.main, wires: [] };
    const gens = g.main.cells.flatMap((c, i) => (c && isManualGen(c.kind) ? [i] : []));
    expect(gens.length).toBeGreaterThan(1);
    // 범위 안 수동 생성기는 모두 만들기 시작한다
    expect([...pressCells(g, gens)]).toEqual(gens);
    for (const i of gens) expect(g.rt[i]!.making).toBeGreaterThanOrEqual(0);
    // 다시 누르면 칸마다 클릭 강화가 걸리고, 간격 제한은 한 번만 센다
    pressCells(g, gens);
    expect(g.events.filter((e) => e.type === 'boost')).toHaveLength(gens.length);
    expect(g.clickWait).toBeGreaterThan(0);
    pressCells(g, gens);
    expect(g.events.filter((e) => e.type === 'boost')).toHaveLength(gens.length);
  });
  it('구역 안 클릭 가속: 누른 구역 한 벌만 빨라지고, 같은 설계의 다른 구역은 그대로다 (B121)', () => {
    const g = SCENARIOS.zone3.make();
    g.levels = { ...g.levels, auto_click: 12, auto_click_time: 4, zone_surge: 1, click_range: 1 };
    applyLevels(g); refresh(g);
    expect([g.stats.auto_click, g.stats.zone_surge]).toEqual([300, 1]);
    const base = g.last.fx.energy, copies = 19 * 7;
    expect(base).toBeGreaterThan(0);
    // 맨 위 구역 6 안의 구역 4 에 들어가 장치를 모두 누른다 (설계 하나를 19 × 7 = 133 벌이 나눠 쓴다)
    const inner = gridAtPath(g, [6, 4])!;
    const all = inner.cells.flatMap((c, i) => (c ? [i] : []));
    expect(pressZone(g, [6, 4], all)).toBe(true);
    close(g.last.fx.energy, base * (1 + (g.stats.auto_click_mult - 1) / copies));
    expect(surgeMultAt(g, [6, 4], all[0])).toBe(g.stats.auto_click_mult);
    expect(surgeMultAt(g, [6, 5], all[0])).toBe(1); // 옆 구역은 그대로
    expect(pressZone(g, [6, 4], all)).toBe(false); // 0.1초 간격
    // 시간이 다 되면 풀린다
    for (let t = 0; t < 301; t += 1) tick(g, 1);
    expect(g.zoneSurge).toEqual([]);
    close(g.last.fx.energy, base);
    // 칸 전체 가속: 맨 위 구역 3 (안에 구역 7벌) 전체
    expect(surgeWhole(g, [], 3)).toBe(true);
    close(g.last.fx.energy, base * (1 + (g.stats.auto_click_mult - 1) * 7 / copies));
    // 한 단 안에서도: 구역 7 안의 구역 1 전체
    expect(surgeWhole(g, [7], 1)).toBe(true);
    close(g.last.fx.energy, base * (1 + (g.stats.auto_click_mult - 1) * 8 / copies));
    expect(surgeWhole(g, [7, 1], 23)).toBe(false); // 구역이 아닌 칸은 아니다
    // 노드가 없으면 칸 전체 가속은 안 된다
    const h = SCENARIOS.zone3.make();
    expect(surgeWhole(h, [], 3)).toBe(false);
  });
  it('클릭 가속 시간 II · 칸 전체 가속 노드', () => {
    expect(computeStats({ auto_click: 12 }).auto_click).toBe(60);
    expect([1, 2, 3, 4].map((l) => computeStats({ auto_click: 12, auto_click_time: l }).auto_click)).toEqual([120, 180, 240, 300]);
    expect(NODE.auto_click_time.requires.all).toEqual([{ node: 'auto_click', minLevel: 12 }]);
    expect(NODE.zone_surge.requires.all.map((r) => r.node)).toEqual(['auto_click_time', 'expand_2']);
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
  it('새 게임을 시나리오 없이 공간 확장 2 까지 플레이한다 (8 × 6 → 12 × 9 → 위아래가 평평한 157칸 → 한 변 2)', () => {
    const g = ready();
    E.connect(g, p, 10, ASM); E.connect(g, p, 26, ASM);
    let box = -1;
    let gens = [10, 26], asms = [ASM];
    const hand = () => {
      for (const c of gens) startMaking(g, c);
      for (const c of [...asms, ...gens]) if (boost(g, c)) break;
      if (box >= 0 && storeTotal(g.rt[box]!) > 900) emptyStore(g, box);
      tick(g, 0.1);
    };
    const buy = (id: string) => { for (let i = 0; nodeState(g, id) !== 'ready'; i++) { if (i > 40000) throw new Error(`막혔다: ${id}`); hand(); } expect(buyNode(g, id)).toBe(true); };
    const put = (i: number, d: Device) => { while (E.place(g, p, i, d) === 'energy') hand(); };
    buy('basic_storage');
    put(37, { kind: 'manual_storage', rot: 0 }); box = 37;
    expect(E.connect(g, p, ASM, 37)).toBeNull();
    for (const id of ['click_boost', 'manual_quark_expand', 'quark_queue', 'hand_assembler_expand', 'recipe_hydrogen']) buy(id);
    // 공허주머니는 수소가 든다: 핵자 조립기를 하나 더 놓고, 보관함의 양성자와 전자를 이어 수소를 만들어 보관함에 모은다
    const H = 22;
    put(5, { kind: 'manual_electron', rot: 0 }); gens.push(5);
    put(H, { kind: 'manual_assembler', rot: 0 }); asms.push(H);
    for (const [a, b] of [[37, H], [5, H], [H, 37]]) expect(E.connect(g, p, a, b), `${a}→${b}`).toBeNull();
    // 장치 한도 → 판 넓히기 (8 × 6 → 12 × 9) → 장치 한도 II → 공간 확장 1 (위아래가 평평한 17 × 13). 옛 판은 가운데로 (가로 2 · 세로 1 칸, 그다음 2 · 2 칸)
    const shift = (w: number, n: number, dy: number) => { const at = (i: number) => (Math.floor(i / w) + dy) * n + (i % w) + 2; gens = gens.map(at); asms = asms.map(at); box = at(box); };
    for (const id of ['device_limit', 'board_widen']) buy(id);
    expect([g.stage, g.main.size, g.main.h, g.stats.device_limit]).toEqual([0, 12, 9, 48]);
    shift(8, 12, 1);
    for (const id of ['device_limit_2', 'expand_1']) buy(id);
    expect([g.stage, g.main.size, g.main.flat, g.stats.device_limit]).toEqual([1, 17, 4, 96]);
    shift(12, 17, 2);
    expect(g.main.cells[box]?.kind).toBe('manual_storage');
    for (const id of ['click_range', 'void_pouch', 'auto_generators', 'assembler']) buy(id);
    // 왼쪽 위 빈 곳에 자동 양성자 줄: 업 둘은 조립기 위 입력, 다운은 왼쪽 입력, 조립기 오른쪽에 공허주머니 입구
    put(53, { kind: 'gen_up', rot: 0 }); put(55, { kind: 'gen_up', rot: 0 }); put(87, { kind: 'gen_down', rot: 0 });
    put(89, { kind: 'assembler', rot: 0, recipe: 'proton' }); put(91, { kind: 'void_in', rot: 0 });
    for (const [a, b, port] of [[53, 89, 0], [55, 89, 0], [87, 89, 2], [89, 91, -1]]) expect(E.connect(g, p, a, b, port), `${a}→${b}`).toBeNull();
    buy('expand_2');
    expect([g.stage, g.main.size, g.main.cells[4]?.kind]).toEqual([2, 3, 'zone']);
  });
});

describe('육각 판 (PRD 4)', () => {
  it('시작 판 8 × 6 → 판 넓히기 12 × 9 (직사각), 공간 확장 1 에서 위아래가 평평한 육각 157칸. 상자 귀퉁이는 판 밖이고, 테두리 포트는 판의 꼭짓점 (B125 · B127)', () => {
    expect([stageDim(0), stageDim(0, true), stageDim(1)].map((n) => [dimW(n), dimH(n), cellCount(n)])).toEqual([[8, 6, 48], [12, 9, 108], [17, 13, 157]]);
    // 한 변 N 육각 구역 판 (B124): 가운데 칸에서 육각 거리 N − 1 안
    const w = zoneDim(7);
    for (let i = 0; i < dimCount(w); i++) {
      expect(inBoard(w, i)).toBe(cubeDist(toCube(w, i), toCube(w, midCell(w))) <= 6);
      if (inBoard(w, i)) { expect(cellAt(w, center(w, i))).toBe(i); expect(fromCube(w, toCube(w, i))).toBe(i); } else expect(fromCube(w, toCube(w, i))).toBe(-1);
    }
    // 위아래가 평평한 판: 가운데 줄은 17칸이 다 판이고, 맨 위 · 아래 줄은 지그재그, 양 끝은 뾰족하다
    const n = stageDim(1), c = center(n, midCell(n));
    expect(midCell(n)).toBe(6 * 17 + 8);
    expect(Array.from({ length: 17 }, (_, x) => inBoard(n, 6 * 17 + x)).every(Boolean)).toBe(true);
    expect(Array.from({ length: 17 }, (_, x) => (inBoard(n, 12 * 17 + x) ? 1 : 0)).join('')).toBe('00001010101010000');
    expect([0, 16, 5 * 17, 7 * 17 + 16].map((i) => inBoard(n, i))).toEqual([false, false, false, false]);
    for (let i = 0; i < dimCount(n); i++) if (inBoard(n, i)) { expect(cellAt(n, center(n, i))).toBe(i); expect(fromCube(n, toCube(n, i))).toBe(i); const q = center(n, i); expect(Math.hypot(q.x - c.x, q.y - c.y)).toBeLessThan(4 * Math.sqrt(3) + 1e-6); }
    // 판 가운데에서 여섯 포트까지 거리가 같고(꼭짓점 칸 너머), 칸의 포트와 같은 방향이다
    const far = [supplyId(0), supplyId(1), supplyId(2), resultId(0), resultId(1), resultId(2)].map((id) => { const q = portPoint(n, id); return Math.hypot(q.x - c.x, q.y - c.y); });
    for (const d of far) expect(d).toBeCloseTo(4 * Math.sqrt(3) + HEX_R, 6);
    expect(portPoint(n, resultId(0)).y).toBeCloseTo(c.y, 6); // 결과구 0 은 오른쪽 꼭짓점
    for (const id of [supplyId(0), resultId(1)]) expect(cellAt(n, portPoint(n, id))).toBe(-1);
  });
  it('열마다 반 칸씩 엇갈린다. 점 → 칸, 칸 → 세 축 좌표가 서로 맞는다', () => {
    for (const n of [3, 8, 16]) for (let i = 0; i < n * n; i++) {
      expect(cellAt(n, center(n, i))).toBe(i);
      expect(fromCube(n, toCube(n, i))).toBe(i);
    }
    // 직사각 판 (가로 × 세로): 칸 번호는 y * 가로 + x, 판 밖은 -1
    for (const n of [{ w: 8, h: 6 }, { w: 12, h: 9 }, { w: 16, h: 12 }]) {
      for (let i = 0; i < n.w * n.h; i++) { expect(cellAt(n, center(n, i))).toBe(i); expect(fromCube(n, toCube(n, i))).toBe(i); }
      expect(fromCube(n, toCube(n.w, n.w * n.h))).toBe(-1);
    }
    // 홀수 열은 반 칸 아래
    expect(center(8, 1).y - center(8, 0).y).toBeCloseTo(0.5);
    // 이웃 칸과는 변 가운데를 함께 쓴다
    for (let s = 0; s < 6; s++) { const j = neighbor(8, 27, s), a = sideMid(8, 27, s), b = sideMid(8, j, (s + 3) % 6); expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-9); }
    expect(flower(16, 0, 1)).toBeNull();
    expect([flower(16, 51, 1)!.length, flower(16, 51, 2)!.length]).toEqual([7, 19]);
  });
  it('장치는 입력 3 · 출력 3 이 꼭짓점에 있다: 왼쪽 반이 입력, 오른쪽 반이 출력. 60도씩 돈다', () => {
    const a: Device = { kind: 'assembler', rot: 0, recipe: 'proton' };
    expect([inPorts(a).map((p) => portSide(a, p)), outPorts(a).map((o) => outSide(a, o))]).toEqual([[3, 2, 4], [0, 5, 1]]);
    const b = { ...a, rot: 2 };
    expect([inPorts(b).map((p) => portSide(b, p)), outPorts(b).map((o) => outSide(b, o))]).toEqual([[5, 4, 0], [2, 1, 3]]);
    // 선의 끝은 칸의 꼭짓점이다
    const g = new Builder(8); g.add({ kind: 'gen_up' }, 9); g.add({ kind: 'storage' }, 30); g.wire([9], 30);
    const d = g.grid(), [p, q] = [wireRoute(d, d.wires[0])[0], wireRoute(d, d.wires[0]).at(-1)!];
    expect([Math.hypot(p.x - center(8, 9).x, p.y - center(8, 9).y), Math.hypot(q.x - center(8, 30).x, q.y - center(8, 30).y)].map((x) => x.toFixed(6))).toEqual([HEX_R.toFixed(6), HEX_R.toFixed(6)]);
    // 생성기는 입력이 없고, 천체 조립기 · 공허주머니 입구는 출력이 없다
    expect([inPorts({ kind: 'gen_up', rot: 0 }), outPorts({ kind: 'celestial', rot: 0 }), outPorts({ kind: 'void_in', rot: 0 })]).toEqual([[], [], []]);
    // 보관함은 여섯 변을 고른다
    expect(ioOf({ kind: 'storage', rot: 0 })).toHaveLength(6);
  });
  it('선은 칸을 차지하지 않고 칸 사이 틈(육각의 변)을 따라간다. 길이는 흐름을 바꾸지 않는다', () => {
    const b = new Builder(10);
    b.add({ kind: 'gen_up' }, 0); b.add({ kind: 'storage' }, 77); b.add({ kind: 'gen_up' }, 44);
    b.wire([0], 77);
    const g = b.grid(), path = wireRoute(g, g.wires[0]);
    // 모든 점이 어떤 칸의 꼭짓점이나 변 가운데에 있다 (칸 가운데를 지나지 않는다)
    for (const q of path) { const c = center(10, cellAt(10, q)), d = Math.hypot(q.x - c.x, q.y - c.y); expect(d > 0.49 && d < HEX_R + 1e-6).toBe(true); }
    expect(wireLength(g, g.wires[0])).toBeGreaterThan(3);
    // 장치가 길 위에 있어도 막히지 않는다
    expect(links(g)).toHaveLength(1);
    expect(hexRoute(10, path[0], path[path.length - 1]).length).toBe(path.length);
  });
  it('구역 결과구는 셋이다. 결과구마다 다른 자원을 내고, 이어 받지 않은 결과구만 막힌다', () => {
    const b = new Builder(16, 1);
    const u = b.add({ kind: 'gen_up' }), d = b.add({ kind: 'gen_down' }), e = b.add({ kind: 'gen_electron' });
    b.wire([u], RESULT, 0); b.wire([d], resultId(1), 0); b.wire([e], resultId(2), 0);
    const z = b.design(), a = analyze(z, env());
    expect(a.outsRes).toEqual(['up_quark', 'down_quark', 'electron']);
    close(a.modes[0].out, 3);
    // 바깥에서 결과구 1 만 받으면 다운쿼크만 나간다
    const top = new Builder(3, 2);
    const c = top.add(zone(z), 0), box = top.add({ kind: 'storage' }, 1);
    top.wires.push({ from: c, to: box, port: 3, out: 1 });
    const r = evaluate(top.grid(), env());
    expect(r.links[0].res).toBe('down_quark');
    close(r.links[0].flow, 1);
  });
  it('판 테두리 포트: 공급구는 왼쪽 · 왼아래 · 왼위, 결과구는 오른쪽 · 오른위 · 오른아래', () => {
    const W = 2 * HEX_R + 9 * 1.5 * HEX_R;
    expect(W).toBeCloseTo(boardW(10));
    expect([0, 1, 2].map((p) => portPoint(10, supplyId(p)).x)).toEqual([0, 0, 0]);
    for (const p of [0, 1, 2]) expect(portPoint(10, resultId(p)).x).toBeCloseTo(W);
    expect([portPoint(10, supplyId(0)).y, portPoint(10, RESULT).y]).toEqual([5.25, 5.25]);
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
    // 1단 구역 판(위아래가 평평한 육각, 17 × 13 상자)의 칸 144 와 그 오른쪽 둘째 칸
    const g = makeGame({ levels: levelsFor('expand_1', 'storage', 'auto_generators'), energy: 1000 }), p = E.mainPlace();
    E.place(g, p, 144, { kind: 'storage', rot: 0 }); E.place(g, p, 146, { kind: 'gen_up', rot: 0 });
    expect(g.energy).toBe(1000 - 100 - 50);
    g.rt[144]!.store.helium = 3;
    expect(E.remove(g, p, [144, 146])).toBe('stored');
    expect(g.energy).toBe(900);
    g.rt[144]!.store = {};
    expect(E.remove(g, p, [144])).toBeNull();
    expect(g.energy).toBe(1000);
  });
  it('원소 비용은 공허주머니와 모든 보관함에서 빠진다', () => {
    const b = new Builder(10);
    b.add({ kind: 'storage' }, 0); b.add({ kind: 'storage' }, 5);
    // Lv.1 은 에너지만 들고 헬륨은 Lv.2 부터 (B117)
    const need = NODE.quark_production.cost.find((c) => c.resource === 'helium')!.values[1];
    const g = makeGame({ main: b.grid(), levels: levelsFor('recipe_helium', 'quark_production:1'), energy: 2e8, void: { helium: need * 0.3 } });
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
  it('판 넓히기 · 확장 1: 8 × 6 → 12 × 9 → 위아래가 평평한 157칸의 가운데로. 배치 · 선 · 낱개가 그대로고, 판 밖으로 나간 귀퉁이 장치는 가장 가까운 빈 칸으로 (B127)', () => {
    const g = SCENARIOS.connect.make();
    g.rt[10]!.queue = ['up_quark'];
    g.energy = 1e4;
    expect(buyNode(g, 'expand_1')).toBe(false); // 장치 한도 → 판 넓히기 → 장치 한도 II 다음
    expect(buyNode(g, 'device_limit')).toBe(true);
    expect(buyNode(g, 'board_widen')).toBe(true);
    // (2, 1) → (4, 2), (3, 2) → (5, 3)
    expect([g.stage, g.main.size, g.main.h, g.main.cells[28]?.kind, g.main.cells[41]?.kind]).toEqual([0, 12, 9, 'manual_up', 'manual_assembler']);
    expect(g.events).toContainEqual({ type: 'expand', stage: 0 });
    // 12 × 9 의 왼쪽 위 귀퉁이 (0, 0) 은 위아래가 평평한 판 밖으로 나간다
    expect(E.place(g, top, 0, { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(E.connect(g, top, 0, 41)).toBeNull();
    expect(buyNode(g, 'device_limit_2')).toBe(true);
    expect(buyNode(g, 'expand_1')).toBe(true);
    // → (6, 4), (7, 5): 가로 · 세로 2 칸씩
    expect([g.stage, g.main.size, g.main.flat, g.main.cells[74]?.kind, g.main.cells[92]?.kind]).toEqual([1, 17, 4, 'manual_up', 'manual_assembler']);
    expect(g.main.wires).toContainEqual(expect.objectContaining({ from: 74, to: 92, port: 2 }));
    expect(g.rt[74]!.queue).toEqual(['up_quark']);
    expect(g.events).toContainEqual({ type: 'expand', stage: 1 });
    const n = dimOf(g.main), e = g.main.cells.findIndex((c) => c?.kind === 'manual_electron');
    expect(inBoard(n, 2 * 17 + 2)).toBe(false);
    expect(inBoard(n, e)).toBe(true);
    expect(cubeDist(toCube(n, e), toCube(n, 2 * 17 + 2))).toBe(1);
    expect(g.main.wires).toContainEqual(expect.objectContaining({ from: e, to: 92 }));
    expect(g.main.cells.every((c, i) => !c || inBoard(n, i))).toBe(true);
    // 저장했다 읽어도 육각 판 그대로
    expect(deserialize(serialize(g)).main).toMatchObject({ size: 17, h: 13, flat: 4 });
  });
  it('확장 2: 판이 1단 구역이 되어 3 × 3 의 가운데에 앉는다. 생산은 그대로, 보관함에 든 것은 그 칸의 합으로 남는다', () => {
    const g = SCENARIOS.expand2.make();
    run(g, 2);
    const e = g.last.fx.energy, h = g.rt.reduce((s, x) => s + (x?.store.hydrogen ?? 0), 0);
    expect(h).toBeGreaterThan(1);
    expect(buyNode(g, 'expand_2')).toBe(true);
    expect([g.stage, g.main.size, g.main.cells.filter((c) => c).length]).toEqual([2, 3, 1]);
    expect(g.main.cells[4]!.design).toMatchObject({ tier: 1, size: 17, h: 13, flat: 4 });
    close(g.rt[4]!.store.hydrogen!, h);
    run(g, 1);
    close(g.last.fx.energy, e);
  });
  it('확장 3 ~ 9: 옛 판은 새 판의 가운데, 짝수면 조금 왼쪽 위 (⌊(k − 1) / 2⌋)', () => {
    const h = SCENARIOS.zone2.make();
    for (let s = 3; s <= 9; s++) {
      h.energy = 1e60; expect(buyNode(h, `expand_${s}`)).toBe(true);
      // 한 변 s 육각 → 상자 2s − 1, 가운데 칸
      const n = 2 * s - 1, m = Math.floor((n - 1) / 2);
      expect(midIndex(n)).toBe(m);
      expect([h.main.size, h.main.hex, h.main.cells.filter((c) => c).length, h.main.cells[m * n + m]?.design?.tier]).toEqual([n, s - 1, 1, s - 1]);
    }
  });
  it('구역 안에 놓으면 바로 내고 빼면 바로 돌려받는다. 수동 장치는 구역 안에, 기본 장치는 구역 화면에 놓을 수 없다', () => {
    const g = SCENARIOS.zone2.make(), e = g.energy;
    expect(E.place(g, inside(0), 0, { kind: 'gen_up', rot: 0 })).toBe('occupied'); // 육각 판의 상자 귀퉁이는 판 밖
    expect(E.place(g, inside(0), 144, { kind: 'gen_up', rot: 0 })).toBeNull();
    expect([g.energy, g.main.cells[0]?.kind]).toEqual([e - 50, 'zone']);
    expect(E.place(g, inside(0), 145, { kind: 'manual_up', rot: 0 })).toBe('manual');
    expect(E.place(g, top, 1, { kind: 'gen_up', rot: 0 })).toBe('tier');
    expect(E.place(g, top, 1, { kind: 'celestial', rot: 0 })).toBe('locked');
    expect(E.remove(g, inside(0), [144])).toBeNull();
    expect(g.energy).toBe(e);
    // 구역은 돌지 않고 옮기지 않는다
    E.rotate(g, top, [4]);
    expect(g.main.cells[4]!.rot).toBe(0);
    expect(E.moveMany(g, top, [4], 4, 5)).toBe('tier');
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
    // 2단 판은 한 변 2 육각: 가운데와 둘레 6칸 (상자 3 × 3 의 귀퉁이 0 · 2 는 판 밖)
    expect(E.fillPlan(g, top, 4)).toMatchObject({ empty: 6, over: 0, cost: one * 6, fit: 3 });
    expect(E.fillZones(g, top, 4)).toBe(3);
    expect([1, 3, 5].every((i) => g.main.cells[i] === src)).toBe(true);
    g.energy = 1e9;
    expect(E.fillZones(g, top, 4)).toBe(3);
    expect(g.main.cells.every((c, i) => c === src || !inBoard(dimOf(g.main), i))).toBe(true);
    run(g, 0.5);
    close(g.last.fx.energy, base * 7);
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
    const g = SCENARIOS.star.make(), [a, b, c] = g.main.cells.flatMap((x, i) => (x?.kind === 'zone' ? [i] : []));
    expect(E.remove(g, top, [a, b])).toBeNull();
    expect(E.fillPlan(g, top, c).cells).toEqual([a, b]);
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
    const cost = E.clipCost(g, p, clip);
    expect(cost).toBeGreaterThan(460); // 기본 가격 합 460. 생성기는 판에 산 대수만큼 올라 있다 (B114)
    expect(E.paste(g, p, clip, 7 * 17 + 2)).toBeNull();
    expect(g.energy).toBe(600 - cost);
    close(g.last.fx.energy, 12);
    expect(E.paste(g, p, clip, 10 * 17 + 6)).toBe('energy');
    expect(E.paste(g, p, clip, 8 * 17 + 12)).toBe('occupied'); // 판 밖으로 나간다
    expect(E.paste(g, p, clip, 9 * 17 + 2)).toBe('occupied'); // 육각 판의 비스듬한 변 밖으로 나간다
  });
  it('여럿을 한꺼번에 옮기면 같은 간격으로 가고 선 · 상태가 따라간다. 하나라도 걸리면 그대로', () => {
    const g = SCENARIOS.auto.make(), p = E.mainPlace(), n = g.main.size;
    run(g, 1);
    const list = [...AUTO.u, AUTO.e, AUTO.d, AUTO.p, AUTO.h, AUTO.sink], kinds = list.map((i) => g.main.cells[i]!.kind), wires = g.main.wires.length;
    const out = g.last.fx.energy, energy = g.energy;
    expect(E.moveMany(g, p, list, 16, 0)).toBe('occupied');
    expect(E.moveMany(g, p, list, 0, 15 * n)).toBe('occupied');
    // 자기 무리끼리는 겹쳐도 된다. 짝수 칸만큼 옆으로 옮기면 칸 번호도 그만큼 옮는다
    expect(E.moveMany(g, p, list, 0, 2)).toBeNull();
    expect(E.moveMany(g, p, list.map((i) => i + 2), 2, 2 + 5 * n)).toBeNull();
    expect(list.map((i) => g.main.cells[i + 2 + 5 * n]?.kind)).toEqual(kinds);
    expect(list.every((i) => !g.main.cells[i] || list.includes(i - 2 - 5 * n))).toBe(true);
    expect(g.main.wires).toHaveLength(wires);
    expect(g.energy).toBe(energy);
    run(g, 1);
    close(g.last.fx.energy, out);
  });
});

describe('장치 한도 (PRD 4.1)', () => {
  const top = E.mainPlace(), inside = (...path: number[]): E.Place => ({ path });
  it('시작 판은 12대. 생성기 · 조립기만 세고, 보관함은 세지 않는다', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('recipe_hydrogen', 'basic_storage', 'quark_queue:1', 'manual_quark_expand'), energy: 1e4 });
    expect([E.deviceLimit(g, top), E.limitedCount(g.main)]).toEqual([12, 3]);
    const free = g.main.cells.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0 && inBoard(dimOf(g.main), i));
    for (let k = 0; k < 9; k++) expect(E.place(g, top, free[k], { kind: 'manual_electron', rot: 0 })).toBeNull();
    expect(E.limitLeft(g, top)).toBe(0);
    expect(E.place(g, top, free[9], { kind: 'manual_up', rot: 0 })).toBe('limit');
    expect(E.place(g, top, free[9], { kind: 'manual_storage', rot: 0 })).toBeNull();
    // 철거하면 다시 놓을 수 있다
    g.levels.click_boost = 1;
    expect(E.remove(g, top, [free[0]])).toBeNull();
    expect(E.place(g, top, free[0], { kind: 'manual_up', rot: 0 })).toBeNull();
  });
  it('12 → 24 (8 × 6) → 판 넓히기 48 → 72 (12 × 9) → 공간 확장 1 96 → 120 → 144 (16 × 12)', () => {
    const steps = ['device_limit', 'board_widen', 'device_limit_2', 'expand_1', 'device_limit_3:1', 'device_limit_3:2'];
    expect([0, ...steps.map((_, k) => k + 1)].map((k) => computeStats(k ? levelsFor(...steps.slice(0, k)) : {}).device_limit)).toEqual([12, 24, 48, 72, 96, 120, 144]);
    // 넓히기 · 확장은 그 앞 한도 업그레이드가 있어야 연다
    expect(NODE.board_widen.requires.all).toEqual([{ node: 'device_limit', minLevel: 1 }]);
    expect(NODE.expand_1.requires.all).toEqual([{ node: 'device_limit_2', minLevel: 1 }]);
    expect(NODE.device_limit_3.requires.all).toEqual([{ node: 'expand_1', minLevel: 1 }]);
    const g = SCENARIOS.auto.make();
    expect([g.main.size, g.main.flat, E.deviceLimit(g, top), E.limitedCount(g.main)]).toEqual([17, 4, 96, 6]);
    g.levels = { ...g.levels, device_limit_3: 2 }; g.stats = statsOf(g.levels, g.cel.k);
    expect(E.deviceLimit(g, top)).toBe(144);
  });
  it('붙여넣기는 한도를 넘는 만큼 막고, 넘는 수를 알려 준다', () => {
    const g = SCENARIOS.auto.make();
    g.energy = 1e6; g.stats = { ...g.stats, device_limit: 24 };
    const clip = E.copy(g.main, [...AUTO.u, AUTO.e, AUTO.d, AUTO.p, AUTO.h, AUTO.sink])!;
    for (const at of [6, 6 * 17 + 2, 10 * 17 + 6]) expect(E.paste(g, top, clip, at)).toBeNull();
    expect([E.limitedCount(g.main), E.clipOver(g, top, clip)]).toEqual([24, 6]);
    expect(E.paste(g, top, clip, 7 * 17 + 8)).toBe('limit');
  });
  it('구역마다 따로 센다. 구역 복사 · 판 전체 복사는 한도와 상관없다. 썸네일 채움은 한도 대비', () => {
    const g = SCENARIOS.zone2.make();
    expect(E.deviceLimit(g, inside(4))).toBe(96);
    g.stats = { ...g.stats, device_limit: 24 };
    expect([E.deviceLimit(g, top), E.deviceLimit(g, inside(4)), E.limitedCount(E.gridAt(g, inside(4)))]).toEqual([Infinity, 24, 24]);
    expect(E.place(g, inside(4), 8 * 17 + 2, { kind: 'gen_up', rot: 0 })).toBe('limit');
    expect(E.place(g, inside(0), 144, { kind: 'gen_up', rot: 0 })).toBeNull();
    expect(E.fillZones(g, top, 4)).toBe(6);
    for (const i of [1, 3, 4, 5, 6, 7, 8]) expect(E.limitedCount(E.gridAt(g, inside(i)))).toBe(24);
    expect([fillLevel(hydrogenZone(4, 4), 24), fillLevel(hydrogenZone(2, 2), 24), fillLevel(hydrogenZone(1), 24), fillLevel(hydrogenZone(4, 4), 64)]).toEqual([3, 2, 1, 2]);
  });
});

describe('선 (PRD 5.4)', () => {
  const top = E.mainPlace();
  const board = () => makeGame({ levels: levelsFor('expand_1', 'assembler', 'storage', 'click_boost', 'recipe_hydrogen'), energy: 1e6 });
  it('잇면 받는 쪽을 바라보는 출력 포트를 고른다. 선은 장치 한도에 세지 않고 칸도 차지하지 않는다', () => {
    const g = board();
    E.place(g, top, 104, { kind: 'gen_up', rot: 0 }); E.place(g, top, 109, { kind: 'storage', rot: 0 });
    expect(E.connect(g, top, 104, 109)).toBeNull();
    expect(E.limitedCount(g.main)).toBe(1);
    for (let i = 105; i < 109; i++) expect(E.place(g, top, i, { kind: 'storage', rot: 0 })).toBeNull();
    run(g, 2);
    expect(g.rt[109]!.store.up_quark).toBeGreaterThan(0);
    // 고른 출력 포트로 잇는다
    expect(E.connect(g, top, 104, 105, -1, 2)).toBeNull();
    expect(g.main.wires[1].out).toBe(2);
  });
  it('옮기거나 돌려도 선이 따라간다', () => {
    const g = board();
    E.place(g, top, 104, { kind: 'gen_up', rot: 0 }); E.place(g, top, 109, { kind: 'storage', rot: 0 });
    E.connect(g, top, 104, 109);
    expect(E.move(g, top, 109, 174)).toBeNull();
    E.rotate(g, top, [104]);
    expect(g.main.cells[104]!.rot).toBe(1);
    expect(links(g.main)).toHaveLength(1);
    run(g, 2);
    expect(g.rt[174]!.store.up_quark).toBeGreaterThan(0);
  });
  it('낱개는 선이 길수록 늦게 닿는다. 들어서는 간격(처리량)은 그대로다', () => {
    const arrive = (far: number) => {
      const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage'), energy: 100 });
      g.main = { ...g.main, wires: [] };
      const up = HAND_UP, box = HAND_UP + far;
      E.place(g, top, box, { kind: 'manual_storage', rot: 0 });
      expect(E.connect(g, top, up, box)).toBeNull();
      g.rt[up]!.queue = ['up_quark'];
      let t = 0;
      while (!(g.rt[box]!.store.up_quark ?? 0) && t < 5) { tick(g, 0.05); t += 0.05; }
      return t;
    };
    expect(arrive(5)).toBeGreaterThan(arrive(2));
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
  it('첫 빛: 수소 조립기에 양성자를 대는 핵자 조립기가 보관함에도 이어지면 나뉜다고 알리고, 전자 생성기가 가득 차면 양성자가 모자라다고 알린다', () => {
    const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('celestial_assembler', 'recipe_hydrogen', 'basic_storage', 'quark_queue:1', 'hand_assembler_expand'), energy: 1000, cel: { k: 1, got: {} } });
    const ele = 11, hasm = 13, box = 45;
    E.place(g, top, 30, E.celDevice(g)!); E.place(g, top, ele, { kind: 'manual_electron', rot: 0 }); E.place(g, top, hasm, { kind: 'manual_assembler', rot: 0 }); E.place(g, top, box, { kind: 'manual_storage', rot: 0 });
    for (const [a, b] of [[ele, hasm], [START_CELL, hasm], [hasm, 30], [START_CELL, box]]) expect(E.connect(g, top, a, b)).toBeNull();
    refresh(g);
    expect(celSplitLinks(g).map((l) => [l.from, l.to])).toEqual([[START_CELL, box]]);
    expect(celJam(g)).toBeNull();
    g.rt[ele]!.queue = Array(g.stats.output_queue).fill('electron');
    expect(celJam(g)).toEqual({ cell: ele, res: 'electron', lack: 'proton' });
    // 양성자로 골랐으면 수소를 만드는 핵자 조립기(고를 것 없음) 때문에 다시 고르라고 하지 않는다
    expect(handPickHint(g)).toBe('proton');
    E.setHandPick(g, top, START_CELL, 'proton');
    expect(handPickHint(g)).toBeNull();
  });
  it('막힌 까닭: 조합법을 안 열었으면 그 노드, 열었지만 만드는 곳이 없으면 none, 만들지만 안 들어오면 idle', () => {
    const g = makeGame({ ...SCENARIOS.connect.make(), levels: levelsFor('celestial_assembler', 'quark_queue:1'), cel: { k: 1, got: {} } });
    expect(celBlock(g)).toEqual({ res: 'hydrogen', why: 'locked', node: 'recipe_hydrogen' });
    g.levels = levelsFor('celestial_assembler', 'recipe_hydrogen'); refresh(g);
    expect(celBlock(g)).toEqual({ res: 'hydrogen', why: 'none' });
    g.rt[START_CELL]!.queue.push('hydrogen');
    expect(celBlock(g)?.why).toBe('idle');
  });
  it('핵자 조립기에서 만들 것을 고르면 그 조합법의 재료만 받고, 남는 쿼크는 입구 앞 · 생성기에서 기다린다', () => {
    const made = (pick: 'proton' | 'neutron' | null) => {
      const g = makeGame({ ...SCENARIOS.generators.make(), levels: levelsFor('basic_storage') });
      E.setHandPick(g, top, START_CELL, pick);
      g.rt[HAND_UP]!.queue = Array(6).fill('up_quark'); g.rt[HAND_DOWN]!.queue = Array(6).fill('down_quark');
      run(g, 20);
      const left = (c: number) => g.rt[c]!.queue.length + g.flights.filter((f) => f.from === c && f.jam).length;
      return { out: g.rt[START_CELL]!.queue, up: left(HAND_UP), down: left(HAND_DOWN) };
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

describe('에너지 조절 패널 (ROADMAP B110)', () => {
  it('에너지를 바로 정한다. 음수 · 수가 아닌 값은 0, 상한 1e300', () => {
    const g = makeGame({});
    for (const [v, want] of [[5000, 5000], [-3, 0], [NaN, 0], [Infinity, 1e300], [1e400, 1e300]] as const) { setEnergy(g, v); expect(g.energy).toBe(want); }
  });
  it('적은 값을 읽는다: 1e6 · 1,000 · 2.5만 · 3k', () => {
    expect(['1e6', '1,000', '2.5만', '3k', '1억', '많이', ''].map(parseEnergy)).toEqual([1e6, 1000, 25000, 3000, 1e8, null, null]);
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
  it('9단 판(칸 2.8 × 10^16)도 한 틱이 가볍다', () => {
    const g = SCENARIOS.depth9.make();
    const t = performance.now();
    run(g, 5);
    expect((performance.now() - t) / 100).toBeLessThan(8);
    close(g.last.fx.made.hydrogen!, 8 * PROD * 1e40);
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
    expect(statsOf(lv, 0)).toMatchObject({ manual_free: 1, click_range: 1, assembly_ratio: 1, energy_carbon: 1 });
    expect(statsOf(lv, 4)).toMatchObject({ manual_free: 2, click_range: 2, assembly_ratio: 2, drawer: 1, energy_carbon: 5, energy_oxygen: 1 });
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
    expect([g.cel.k, g.main.cells[36], g.stats.manual_free, g.events.some((x) => x.type === 'celestial')]).toEqual([1, null, 3, true]); // 확장 2 + 빅뱅 1
    // 다음 설계도가 나타난다
    expect(E.celDevice(g)).toMatchObject({ kind: 'celestial' });
  });
  it('빅뱅 3분 뒤에는 업 · 다운쿼크 수동 생성기가 종류마다 1대 더 무료', () => {
    const g = SCENARIOS.generators.make();
    expect(E.isFree(g, main, { kind: 'manual_up', rot: 0 })).toBe(false); // 판에 이미 1대
    g.cel = { k: 1, got: {} }; g.stats = statsOf(g.levels, 1);
    expect(E.isFree(g, main, { kind: 'manual_up', rot: 0 })).toBe(true);
    expect(E.isFree(g, main, { kind: 'manual_assembler', rot: 0 })).toBe(false);
  });
  it('큰 천체 조립기는 꽃모양으로 7 · 19칸을 차지하고, 덮인 칸에는 놓을 수 없다. 옮길 수 있고 선은 그 밑으로 다니지 않는다', () => {
    const g = makeGame({ levels: levelsFor('expand_1', 'celestial_assembler', 'assembler', 'recipe_hydrogen', 'click_boost'), energy: 1e6, cel: { k: 4, got: {} } }), d = E.celDevice(g)!;
    expect(d.span).toBe(3);
    expect(E.place(g, main, 5 * 17 + 1, d)).toBe('occupied'); // 판 밖으로 나간다 (육각 판의 왼쪽 변)
    expect(E.place(g, main, 110, d)).toBeNull();
    expect(E.footprint(g.main, 110, d)).toHaveLength(19);
    expect(E.place(g, main, 112, { kind: 'gen_up', rot: 0 })).toBe('occupied');
    expect(E.place(g, main, 114, { kind: 'assembler', rot: 0, recipe: 'hydrogen' })).toBeNull();
    expect(E.move(g, main, 111, 161)).toBeNull(); // 덮인 칸을 눌러 옮겨도 조립기째로
    expect([g.main.cells[161]?.span, g.main.cells[110]]).toEqual([3, null]);
    expect(E.connect(g, main, 114, 161)).toBeNull();
    const path = wireRoute(g.main, g.main.wires[0]), c = center(dimOf(g.main), 161);
    // 끝점(포트)을 빼면 조립기 밑을 지나지 않는다
    expect(path.slice(0, -1).every((q) => Math.hypot(q.x - c.x, q.y - c.y) > 2)).toBe(true);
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
    const g = SCENARIOS.storage.make(), box = 108; // 17 × 13 상자의 (6, 6)
    expect(E.setIo(g, main, box, 1, 'in')).toBe('선을 끊어야 바꾼다');
    expect(E.setIo(g, main, box, 3, null)).toBeNull();
    expect(ioOf(g.main.cells[box]!)).toEqual(['out', 'out', null, null, null, 'out']);
    E.rotate(g, main, [box]);
    expect(ioOf(g.main.cells[box]!)).toEqual(['out', 'out', 'out', null, null, null]);
    expect(links(g.main).filter((l) => l.from === box).map((l) => l.out).sort()).toEqual([0, 1, 2]);
  });
  it('천체 조립기가 든 구역을 복사하면 그 자리는 빈칸, 판 전체 복사는 그 칸을 건너뛴다. 판에 둘이 되는 길이 없다', () => {
    const g = SCENARIOS.halley.make(), top = E.mainPlace();
    expect(E.fillPlan(g, top, 1).cells).not.toContain(5);
    expect(E.pasteZone(g, top, 5, g.main.cells[1]!)).toBe('occupied');
    // 1단 구역 안에 둔 칸 크기 조립기
    const b = new Builder(10, 1); b.add({ kind: 'gen_up' }, 0); b.add({ kind: 'celestial', span: 2 }, 22);
    const h = SCENARIOS.zone2.make();
    h.levels.celestial_assembler = 1; h.cel = { k: 2, got: {} };
    h.main = { ...h.main, cells: h.main.cells.map((c, i) => (i === 3 ? zone(b.design()) : c)) };
    expect(findCel(h)).toEqual({ path: [3], cell: 22 });
    expect(E.pasteZone(h, top, 1, h.main.cells[3]!)).toBeNull();
    expect(E.fillZones(h, top, 3)).toBeGreaterThan(0);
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
