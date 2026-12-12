// 장기 페이스: 공간 왜곡 1단계 해금부터 태양 완성까지.
// 판 99칸을 가장 좋은 수소 장치로 채운다고 보고, 수입 · 비용만으로 무엇을 언제 살지 고른다 (PRD 12.5)
// 실행: npm run pace
import { expect, it } from 'vitest';
import { MAIN_SIZE, MAKE_ENERGY, RECIPES, STAR_GOAL, type Res } from '../../src/core/data';
import { price, type Design, type Device } from '../../src/core/design';
import { makeGame } from '../../src/core/game';
import { NODE, levelOf, type Levels } from '../../src/core/tree';
import { Builder, hydrogenDesign, levelsFor, stack } from '../../src/app/scenarios';
import { clock, report } from './report';

const BOARD = 99;
/** 수소 하나에 생기는 에너지 (양성자 + 수소). 에너지 증가 노드를 곱한다 */
const hEnergy = (lv: Levels) => (MAKE_ENERGY.hydrogen ?? 0) * (1 + levelOf(lv, 'energy_hydrogen')) + (MAKE_ENERGY.proton ?? 0) * (1 + levelOf(lv, 'energy_nucleon'));
/** 이 봇이 사는 에너지 증가 노드 — 수소 줄에서 에너지가 생기는 둘 */
const ENERGY_NODES = ['energy_hydrogen', 'energy_nucleon'];
const warp = (design: Design): Device => ({ kind: 'warp', rot: 0, design });

/** 내부 크기 · 조립 비율마다 1단계 수소 장치. [줄 수, 조립기 쌍] — 칸이 허락하는 가장 많은 줄 */
const FIRST: Record<number, Record<number, [number, number]>> = {
  3: { 1: [1, 1], 2: [1, 1], 4: [1, 1] },
  4: { 1: [2, 2], 2: [3, 2], 4: [3, 2] },
  5: { 1: [4, 4], 2: [4, 2], 4: [5, 2] },
};
interface Kind { tier: number; size: number; ratio: number }
const key = (k: Kind) => `${k.tier},${k.size},${k.ratio}`;
const cache = new Map<string, { h: number; price: number }>();
/** 장치 하나의 초당 수소(생산량 배율 1)와 가격 */
function deviceOf(k: Kind) {
  const hit = cache.get(key(k));
  if (hit) return hit;
  const [lines, asms] = FIRST[k.size][k.ratio];
  let d = hydrogenDesign(k.size, lines, asms);
  for (let t = 2; t <= k.tier; t++) d = stack(warp(d), k.size);
  const b = new Builder(MAIN_SIZE);
  const s = b.add({ kind: 'storage' }, 99);
  b.wire([b.add(warp(d))], s);
  const lv = levelsFor(`warp_${k.tier}`, 'storage', ...(k.size > 3 ? [`warp_interior:${k.size - 3}`] : []), ...(k.ratio >= 2 ? ['assembly_ratio_1'] : []), ...(k.ratio >= 4 ? ['assembly_ratio_2'] : []));
  const g = makeGame({ main: b.grid(), levels: lv });
  const v = { h: g.last.fx.made.hydrogen ?? 0, price: price(warp(d)) };
  cache.set(key(k), v);
  return v;
}

/** 원소 한 개에 든 핵자 수. 원소 비용은 그만큼의 수소 줄을 돌려 만든다고 보고 에너지로 바꾼다 */
const nucleons = (r: Res): number => (r === 'proton' || r === 'neutron' ? 1 : r === 'electron' ? 0
  : Object.entries(RECIPES[r] ?? {}).reduce((s, [k, n]) => s + nucleons(k as Res) * n, 0));

function energyCost(lv: Levels, id: string): number {
  const l = levelOf(lv, id);
  return NODE[id].cost.reduce((s, c) => {
    const v = c.values[l] ?? 0;
    return s + (c.resource === 'energy' ? v : v * nucleons(c.resource as Res) * hEnergy(lv));
  }, 0);
}
/** 아직 안 산 선행까지 모두 */
function chainCost(lv: Levels, id: string, seen = new Set<string>()): number {
  if (seen.has(id) || levelOf(lv, id) > 0) return 0;
  seen.add(id);
  return energyCost(lv, id) + NODE[id].requires.all.reduce((s, r) => s + (levelOf(lv, r.node) < r.minLevel ? chainCost(lv, r.node, seen) : 0), 0);
}
/** 다음 레벨 값. 아직 안 샀으면 선행까지 모두 (chainCost 는 이미 산 노드를 0 으로 본다) */
const stepCost = (lv: Levels, id: string) => (levelOf(lv, id) > 0 ? energyCost(lv, id) : chainCost(lv, id));
function buyChain(lv: Levels, id: string): Levels {
  const out = { ...lv };
  const visit = (x: string) => {
    for (const r of NODE[x].requires.all) if (levelOf(out, r.node) < r.minLevel) visit(r.node);
    out[x] = levelOf(out, x) + 1;
  };
  visit(id);
  return out;
}
/** 원소 비용이 붙은 생산량 레벨은 그 원소 조합법이 있어야 한다 */
function recipeFor(lv: Levels, id: string): string | null {
  const l = levelOf(lv, id);
  const c = NODE[id].cost.find((x) => x.resource !== 'energy' && (x.values[l] ?? 0) > 0);
  return c ? `recipe_${c.resource}` : null;
}

export function longPace(opt: { start: number; startIncome: number }) {
  let lv: Levels = levelsFor('warp_1', 'storage');
  let t = opt.start, energy = 0, star = 0, hasStar = false;
  const devices: Kind[] = [];
  const log: { t: number; what: string; income: number }[] = [];
  const best = (): Kind => ({
    tier: Math.max(...Array.from({ length: 10 }, (_, i) => (levelOf(lv, `warp_${i + 1}`) ? i + 1 : 0))),
    size: 3 + levelOf(lv, 'warp_interior'),
    ratio: levelOf(lv, 'assembly_ratio_2') ? 4 : levelOf(lv, 'assembly_ratio_1') ? 2 : 1,
  });
  const mult = () => 10 ** Math.min(levelOf(lv, 'quark_production'), levelOf(lv, 'electron_production'));
  const hRate = () => devices.reduce((s, k) => s + deviceOf(k).h, 0) * mult();
  const income = () => Math.max(opt.startIncome, hRate() * hEnergy(lv));

  interface Choice { what: string; cost: number; gain: number; apply: () => void; must?: boolean }
  const choices = (): Choice[] => {
    const out: Choice[] = [];
    const target = best(), tv = deviceOf(target), m = mult() * hEnergy(lv);
    // 판에 놓거나 바꾼다
    const worst = devices.length < BOARD ? -1 : devices.reduce((w, k, i) => (deviceOf(k).h < deviceOf(devices[w]).h ? i : w), 0);
    const cur = worst < 0 ? null : deviceOf(devices[worst]);
    if (!cur || cur.h < tv.h) {
      out.push({
        what: worst < 0 ? '장치 놓기' : '장치 바꾸기', cost: tv.price - (cur?.price ?? 0), gain: (tv.h - (cur?.h ?? 0)) * m,
        apply: () => { if (worst < 0) devices.push(target); else devices[worst] = target; },
      });
    }
    // 판 전체를 한 단계 좋게 만드는 노드: 노드 값 + 판을 다 바꾸는 값으로 본다
    const whole = (id: string, next: Kind) => {
      if (levelOf(lv, id) >= NODE[id].maxLevel) return;
      const nv = deviceOf(next), cost = stepCost(lv, id) + BOARD * Math.max(0, nv.price - tv.price);
      out.push({ what: NODE[id].name, cost, gain: BOARD * (nv.h - tv.h) * m, apply: () => { lv = buyChain(lv, id); } });
    };
    if (target.tier < 10) whole(`warp_${target.tier + 1}`, { ...target, tier: target.tier + 1 });
    if (target.size < 5) whole('warp_interior', { ...target, size: target.size + 1 });
    if (target.ratio === 1) whole('assembly_ratio_1', { ...target, ratio: 2 });
    else if (target.ratio === 2) whole('assembly_ratio_2', { ...target, ratio: 4 });
    // 생산량: 쿼크 · 전자를 한 레벨씩 같이 (둘 다 올라야 수소가 는다)
    const q = levelOf(lv, 'quark_production');
    if (q < NODE.quark_production.maxLevel) {
      let cost = energyCost(lv, 'quark_production') + energyCost(lv, 'electron_production') + chainCost(lv, 'recipe_helium');
      const r = recipeFor(lv, 'quark_production');
      if (r) cost += chainCost(lv, r);
      out.push({
        what: `생산량 Lv.${q + 1}`, cost, gain: income() * 9,
        apply: () => { if (r) lv = buyChain(lv, r); lv = buyChain(lv, 'recipe_helium'); lv = buyChain(buyChain(lv, 'quark_production'), 'electron_production'); },
      });
    }
    // 에너지 증가: 수소 하나에 생기는 에너지가 는다
    for (const id of ENERGY_NODES) {
      if (levelOf(lv, id) >= NODE[id].maxLevel) continue;
      const next = { ...lv, [id]: levelOf(lv, id) + 1 };
      out.push({ what: `${NODE[id].name} Lv.${levelOf(lv, id) + 1}`, cost: stepCost(lv, id), gain: hRate() * (hEnergy(next) - hEnergy(lv)), apply: () => { lv = buyChain(lv, id); } });
    }
    // 항성 조립기: 10단계 + 철 조합법 뒤. 사면 수소를 붓기 시작한다
    if (!hasStar && levelOf(lv, 'warp_10')) {
      out.push({ what: '항성 조립기', cost: chainCost(lv, 'star_assembler') + 1000, gain: 0, must: true, apply: () => { lv = buyChain(lv, 'star_assembler'); hasStar = true; } });
    }
    return out;
  };

  const LIMIT = opt.start + 3600 * 24 * 365 * 1000;
  let steps = 0;
  while (star < STAR_GOAL && t < LIMIT && steps++ < 20000) {
    const inc = income();
    const cs = choices();
    // 다 갖춰진 뒤 항성이 있으면 붓기만 한다
    const score = (c: Choice) => (c.must ? Math.max(0, c.cost - energy) / inc : Math.max(0, c.cost - energy) / inc + c.cost / Math.max(c.gain, 1e-300));
    const pick = cs.filter((c) => c.must || c.gain > 0).sort((a, b) => score(a) - score(b))[0];
    // 붓는 중이면, 다음 구매까지 걸리는 시간과 다 붓는 시간 중 짧은 쪽
    const wait = pick ? Math.max(0, pick.cost - energy) / inc : Infinity;
    const fill = hasStar ? (STAR_GOAL - star) / Math.max(hRate(), 1e-300) : Infinity;
    if (!pick && !hasStar) break;
    if (fill <= wait) { t += fill; star = STAR_GOAL; log.push({ t, what: '태양 완성', income: inc }); break; }
    t += wait;
    energy += wait * inc;
    if (hasStar) star += wait * hRate();
    energy -= pick!.cost;
    pick!.apply();
    if (pick!.what !== '장치 놓기' && pick!.what !== '장치 바꾸기') log.push({ t, what: pick!.what, income: income() });
  }
  return { log, end: star >= STAR_GOAL ? t : null, levels: lv, hRate: hRate() };
}

it('장기 페이스: 공간 왜곡 1단계부터 태양까지', () => {
  const r = longPace({ start: 600, startIncome: 15 });
  const lines = r.log.map((x) => `${clock(x.t).padStart(14)}  ${x.what.padEnd(16)} 수입 ${x.income.toExponential(2)} E/초`);
  report('장기 페이스 (공간 왜곡 1단계 → 태양)', [
    ...lines,
    '',
    r.end ? `태양 완성: ${clock(r.end)}` : `태양에 닿지 못함. 마지막 초당 수소 ${r.hRate.toExponential(2)}`,
  ]);
  expect(r.log.length).toBeGreaterThan(0);
}, 600000);
