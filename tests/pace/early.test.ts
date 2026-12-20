// 초반 페이스: 새 게임(육각 한 변 5)에서 공간 확장 2 까지 core 함수만으로 플레이하는 봇 (PRD 12.5)
// 실행: npm run pace
import { expect, it } from 'vitest';
import { PRICE, isManual, isManualGen, type BasicKind } from '../../src/core/data';
import { dimOf, type Device } from '../../src/core/design';
import { center, dimH, dimW } from '../../src/core/hex';
import * as E from '../../src/core/edit';
import {
  START_CELL, acceptsItem, boost, growOffset, buyNode, dropLoose, emptyStore, have, income, newGame, refresh, startMaking, storeTotal, tick, type Game,
} from '../../src/core/game';
import { NODE, NODES, levelOf, nextCost, requirementsMet } from '../../src/core/tree';
import { clock, report } from './report';

export interface EarlyOpt {
  name: string;
  /** 초당 클릭 */
  cps: number;
  /** 떠다니는 쿼크를 초당 몇 개 끌어 넣나 */
  drag: number;
  /** 필수 노드 말고 편의 업그레이드도 사나 */
  optional: boolean;
  /** 자동 장치 클릭 생산을 쓰나 */
  autoClick: boolean;
  limit?: number;
}
const p = E.mainPlace();
const REQUIRED = ['manual_quark_generator', 'basic_storage', 'click_boost', 'manual_quark_expand', 'quark_queue', 'hand_assembler_expand', 'recipe_hydrogen', 'auto_generators', 'assembler', 'device_limit', 'board_widen', 'device_limit_2', 'expand_1', 'expand_2'];

export function earlyPace(o: EarlyOpt) {
  const g: Game = newGame();
  const log: { t: number; what: string; energy: number; income: number }[] = [];
  const optional = ['quark_queue', 'click_boost', 'quark_queue_v2', 'quark_production_v1', 'price_lock', ...(o.autoClick ? ['auto_click'] : [])];
  // 선은 칸을 차지하지 않는다. 판 가운데에서 가까운 빈 칸부터
  const frees = () => {
    const c: number[] = [], N = dimOf(g.main), m = center(N, asm0);
    for (let i = 0; i < g.main.cells.length; i++) if (E.roomFor(g.main, i, { kind: 'gen_up', rot: 0 })) c.push(i);
    const d = (i: number) => { const q = center(N, i); return Math.hypot(q.x - m.x, q.y - m.y); };
    return c.sort((a, b) => d(a) - d(b));
  };
  const free = () => frees()[0];
  const put = (kind: BasicKind, extra: Partial<Device> = {}) => {
    const c = free();
    if (c === undefined || E.place(g, p, c, { kind, rot: 0, ...extra })) return -1;
    refresh(g);
    return c;
  };
  /** 잇는다. 길이 없으면 방금 놓은 장치(mover)를 다음 빈자리로 옮겨 가며 다시 해 본다 — 사람이 하듯이. mover 의 마지막 자리를 돌려준다 */
  const link = (a: number, b: number, mover = b) => {
    for (let k = 0; k < 16 && a >= 0 && b >= 0; k++) {
      if (!E.connect(g, p, a, b)) break;
      const next = frees()[k];
      if (next === undefined || E.move(g, p, mover, next)) continue;
      if (a === mover) a = next; else b = next;
      mover = next;
    }
    refresh(g);
    return mover;
  };
  const buy = (id: string) => {
    if (!buyNode(g, id)) return false;
    log.push({ t: g.time, what: `${NODE[id].name}${NODE[id].maxLevel > 1 ? ` Lv.${levelOf(g.levels, id)}` : ''}`, energy: g.energy, income: income(g) });
    return true;
  };
  const cost = (id: string) => (nextCost(g.levels, NODE[id]) ?? [{ res: 'energy', amount: Infinity }]).reduce((s, x) => s + (x.res === 'energy' ? x.amount : 0), 0);
  const price = (k: BasicKind) => E.placeCost(g, p, { kind: k, rot: 0 });
  /** 자동 수소 줄 값: 업 2 · 다운 1 · 전자 1 (산 대수만큼 오른다) · 조립기 2 · 기초 보관함 */
  const lineCost = () => { const u = (k: BasicKind, n = 0) => E.unitPrice(g, p, { kind: k, rot: 0 }, n); return u('gen_up') + u('gen_up', 1) + u('gen_down') + u('gen_electron') + PRICE.assembler * 2 + PRICE.manual_storage; };
  /** 지금 짓는 편이 다음 필수 노드에 더 빨리 닿게 하면 짓는다 */
  const worth = (c: number, gain: number, need: number) => {
    if (c > g.energy) return false;
    if (!need) return true;
    const I = Math.max(0.3, income(g)), e = g.energy;
    return Math.max(0, need - (e - c)) / (I + gain) < Math.max(0, need - e) / I;
  };

  // 수동 묶음: 핵자 조립기 + 업 2 · 다운 1, 수소가 열리면 전자 생성기 · 수소 조립기
  const groups: { asm: number; gens: number[]; h?: number; sink: number }[] = [];
  const autos: { h: number; sink: number }[] = [];
  let sink = -1, clickT = 0, dragT = 0, rr = 0, asm0 = START_CELL, was = dimOf(g.main);
  const dt = 0.05, limit = o.limit ?? 7200;
  // 판 넓히기 · 공간 확장 1: 옛 판이 새 판의 가운데로 옮겨져 칸 번호가 바뀐다
  const sync = () => {
    const now = dimOf(g.main), ow = dimW(was);
    if (dimW(now) === ow && dimH(now) === dimH(was)) return;
    const o = growOffset(was, now);
    was = now;
    if (g.stage >= 2) return;
    const at = (i: number) => (i < 0 ? i : (Math.floor(i / ow) + o.y) * dimW(now) + (i % ow) + o.x);
    asm0 = at(asm0); sink = at(sink);
    for (const x of groups) { x.asm = at(x.asm); x.gens = x.gens.map(at); x.sink = at(x.sink); if (x.h !== undefined) x.h = at(x.h); }
    for (const x of autos) { x.h = at(x.h); x.sink = at(x.sink); }
  };
  while (g.time < limit && !g.levels.expand_2) {
    dragT += dt;
    if (g.loose.length && dragT >= 1 / o.drag) {
      const l = g.loose.find((x) => acceptsItem(g, asm0, x.res));
      if (l) { const c = center(dimOf(g.main), asm0); dropLoose(g, l, c.x, c.y); dragT = 0; }
    }
    const req = REQUIRED.find((id) => !g.levels[id]);
    // 조립기를 열었으면 판 넓히기 사슬보다 자동 수소 줄 하나를 먼저 깐다 (사람이 하듯이 모아서)
    const hold = !!g.levels.assembler && !autos.length && E.limitLeft(g, p) >= 6 && ['device_limit', 'board_widen', 'device_limit_2', 'expand_1'].includes(req ?? '');
    if (req && !hold && requirementsMet(g.levels, NODE[req])) buy(req);
    if (g.levels.expand_2) break;
    sync();
    const need = req && !hold ? cost(req) : 0;
    // 편의 업그레이드: 수입 60초 분 이하이고 다음 필수 노드를 크게 늦추지 않으면
    if (o.optional) for (const id of optional) {
      const c = cost(id);
      if (requirementsMet(g.levels, NODE[id]) && c <= g.energy - (req === 'basic_storage' ? 0 : need * 0.5) && c <= Math.max(20, income(g) * 60)) buy(id);
    }

    if (g.levels.manual_quark_generator && !groups.length) {
      let u = put('manual_up'), d = put('manual_down');
      u = link(u, asm0, u); d = link(d, asm0, d);
      groups.push({ asm: asm0, gens: [u, d], sink: -1 });
    }
    if (g.levels.basic_storage && sink < 0) { sink = link(asm0, put('manual_storage')); groups[0].sink = sink; }
    if (sink >= 0 && !g.levels.auto_generators) {
      const gr = groups.find((x) => x.gens.length < 3);
      // 셋째 생성기: 다음 필수 노드가 중성자를 원하는데 모자라면 다운쿼크 (업 2 · 다운 1 이면 양성자만 나온다)
      const third = (nextCost(g.levels, NODE[req ?? 'expand_2']) ?? []).some((c) => c.res === 'neutron' && have(g, 'neutron') < c.amount) ? 'manual_down' : 'manual_up';
      const can = (k: BasicKind) => !E.buyFail(g, p, { kind: k, rot: 0 });
      if (gr && can(third) && E.limitLeft(g, p) >= 1 && worth(price(third), 1, need)) { const u = put(third); gr.gens.push(link(u, gr.asm, u)); }
      else if (g.levels.recipe_hydrogen) {
        const h = groups.find((x) => x.h === undefined);
        if (h && can('manual_assembler') && E.limitLeft(g, p) >= 2 && worth(price('manual_electron') + price('manual_assembler'), 3, need)) {
          let a = link(h.asm, put('manual_assembler'));
          const e = put('manual_electron'); link(e, a, e);
          a = link(a, h.sink, a); h.h = a;
        }
      }
      if (groups.every((x) => x.gens.length >= 3 && (!g.levels.recipe_hydrogen || x.h !== undefined)) && groups.length < 4 && can('manual_assembler') && can('manual_up') && E.limitLeft(g, p) >= 4 && worth(90, 1, need)) {
        let a = put('manual_assembler');
        const gens = (['manual_up', 'manual_up', 'manual_down'] as const).map((k) => { const x = put(k); return link(x, a, x); });
        a = link(a, sink, a);
        groups.push({ asm: a, gens, sink });
      }
    }
    // 장치 한도 (PRD 4.1): 자동 줄 하나(6대)가 들어갈 자리가 없으면 한도를 올린다
    if (g.levels.assembler && g.stage <= 1 && E.limitLeft(g, p) < 6 && requirementsMet(g.levels, NODE.device_limit_3) && worth(cost('device_limit_3'), 6, need)) buy('device_limit_3');
    sync();
    // 그래도 모자라면 손 묶음을 철거해 자리를 낸다 (전액 환불). 자동 줄이 손보다 낫다
    if (g.levels.assembler && g.stage <= 1 && E.limitLeft(g, p) < 6 && groups.length && worth(lineCost(), 6, need)) {
      const gr = groups.pop()!;
      E.remove(g, p, [...gr.gens, gr.asm, ...(gr.h !== undefined ? [gr.h] : [])], true);
      for (const x of g.main.cells.flatMap((c, i) => (c?.kind === 'manual_electron' && !g.main.wires.some((w) => w.from === i) ? [i] : []))) E.remove(g, p, [x], true);
      refresh(g);
    }
    // 자동 수소 줄: 업 2 · 다운 1 · 전자 1 · 조립기 2 → 기초 보관함
    if (g.levels.assembler && g.stage <= 1 && autos.length < 8 && E.limitLeft(g, p) >= 6 && free() !== undefined && worth(lineCost(), 6, need)) {
      let s = put('manual_storage');
      const pr = put('assembler', { recipe: 'proton' });
      const h = link(pr, put('assembler', { recipe: 'hydrogen' }));
      for (const k of ['gen_up', 'gen_up', 'gen_down'] as const) { const x = put(k); link(x, pr, x); }
      { const x = put('gen_electron'); link(x, h, x); }
      s = link(h, s, s);
      autos.push({ h, sink: s });
    }
    // 가득 찬 보관함은 비운다
    for (const s of [...autos.map((a) => a.sink), sink]) if (s >= 0 && storeTotal(g.rt[s]!) > 990) emptyStore(g, s);

    clickT += dt;
    while (clickT >= 1 / o.cps) {
      clickT -= 1 / o.cps;
      if (o.autoClick && g.stats.auto_click > 0 && autos.length) {
        const best = autos.map((a) => a.h).sort((a, b) => (g.last.cellFx[b]?.energy ?? 0) - (g.last.cellFx[a]?.energy ?? 0))[0];
        if (boost(g, best)) continue;
      }
      const manual = g.main.cells.flatMap((c, i) => (c && isManual(c.kind) && c.kind !== 'manual_storage' ? [i] : []));
      if (!manual.length) break;
      // 예약이 빈 생성기 먼저, 그다음 일하는 장치를 돌아가며 누른다 (화면의 좌클릭과 같다)
      // 중성자가 필요하면 업 1 : 다운 2 로 누른다 (업 2 · 다운 1 로 누르면 양성자만 나온다). 사람이 하는 대로
      const short = NODES.some((n) => requirementsMet(g.levels, n) && (nextCost(g.levels, n) ?? []).some((c) => c.res === 'neutron' && have(g, 'neutron') < c.amount));
      const held = (r: string) => g.rt.reduce((n, x) => n + (x ? [...x.slots, ...x.stock, ...x.queue].filter((y) => y === r).length : 0), 0);
      const skip = short ? (held('down_quark') < held('up_quark') * 2 ? 'manual_up' : 'manual_down') : null;
      const pool = manual.filter((i) => g.main.cells[i]!.kind !== skip);
      const idle = pool.find((i) => isManualGen(g.main.cells[i]!.kind) && g.rt[i]!.orders === 0 && g.rt[i]!.queue.length < g.stats.output_queue);
      const i = idle ?? pool[rr++ % pool.length];
      boost(g, i);
      if (isManualGen(g.main.cells[i]!.kind)) startMaking(g, i);
    }
    tick(g, dt);
    g.events = [];
  }
  return { log, end: g.levels.expand_2 ? g.time : null, income: income(g) };
}

export const EARLY: EarlyOpt[] = [
  { name: '필수 노드만, 초당 4클릭', cps: 4, drag: 1, optional: false, autoClick: false },
  { name: '편의 업그레이드도 사고 자동 장치 클릭 생산 씀, 초당 4클릭', cps: 4, drag: 1, optional: true, autoClick: true },
  { name: '편의 업그레이드도 사고 자동 장치 클릭 생산 씀, 초당 1클릭', cps: 1, drag: 0.5, optional: true, autoClick: true },
];

it('초반 페이스: 새 게임부터 공간 확장 2 까지', () => {
  for (const o of EARLY) {
    const r = earlyPace(o);
    report(`초반 페이스 — ${o.name}`, [
      ...r.log.map((x) => `${clock(x.t).padStart(8)}  ${x.what.padEnd(18)} 수입 ${x.income.toFixed(1)} E/초`),
      r.end ? `공간 확장 2: ${clock(r.end)}` : '두 시간 안에 공간 확장 2 에 닿지 못함',
    ]);
    expect(r.end).not.toBeNull();
  }
}, 600000);
