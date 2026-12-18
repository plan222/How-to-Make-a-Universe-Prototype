// 장기 페이스: 공간 확장 2 부터 태양 완성까지.
// 판은 늘 가장 좋은 1단 수소 구역으로 가득 채운다고 보고(판 전체 복사), 수입 · 비용만으로 무엇을 언제 살지 고른다 (PRD 12.5)
// 실행: npm run pace
import { expect, it } from 'vitest';
import { MAKE_ENERGY, MAX_STAGE, PRICE, RECIPES, STAR_GOAL, type Res } from '../../src/core/data';
import { zoneCells } from '../../src/core/design';
import { NODE, computeStats, levelOf, type Levels } from '../../src/core/tree';
import { levelsFor } from '../../src/app/scenarios';
import { clock, report } from './report';

/** 수소 하나에 생기는 에너지 (양성자 + 수소). 에너지 증가 노드를 곱한다 */
const hEnergy = (lv: Levels) => (MAKE_ENERGY.hydrogen ?? 0) * (1 + levelOf(lv, 'energy_hydrogen')) + (MAKE_ENERGY.proton ?? 0) * (1 + levelOf(lv, 'energy_nucleon'));
/** 이 봇이 사는 에너지 증가 노드 — 수소 줄에서 에너지가 생기는 둘 */
const ENERGY_NODES = ['energy_hydrogen', 'energy_nucleon'];

/** 1단 구역에 들어가는 수소 줄. 칸이 아니라 장치 한도(생성기 · 조립기 수)가 정한다 (PRD 4.1).
 *  한 줄 = 생성기 넷 + 조립기 둘을 조립 비율로 나눈 만큼. 보관함은 한도에 세지 않는다 [재조정 필요] */
const limitOf = (lv: Levels) => computeStats(lv).device_limit;
const lines = (lv: Levels, ratio: number) => Math.floor(limitOf(lv) / (4 + 2 / ratio));
const zonePrice = (lv: Levels, ratio: number) => lines(lv, ratio) * (PRICE.gen_up * 4 + (PRICE.assembler * 2) / ratio) + PRICE.storage;
/** 판 단계 s 에 들어가는 1단 구역 수 */
const zones = (s: number) => zoneCells(s) / zoneCells(1);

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
  let lv: Levels = levelsFor('expand_2', 'storage');
  let t = opt.start, energy = 0, star = 0, hasStar = false;
  const log: { t: number; what: string; income: number }[] = [];
  const stage = () => { let s = 0; while (s < MAX_STAGE && levelOf(lv, `expand_${s + 1}`)) s++; return s; };
  // 조립 비율 I · II 는 가스 구름 · 1m 바위의 보상이다. 봇은 천체를 따로 세지 않고 그 무렵(공간 확장 3 · 7)에 받는다고 본다 (NUMBERS 11.2)
  const ratio = () => (stage() >= 7 ? 4 : stage() >= 3 ? 2 : 1);
  const mult = () => 10 ** Math.min(levelOf(lv, 'quark_production'), levelOf(lv, 'electron_production'));
  const hRate = () => zones(stage()) * lines(lv, ratio()) * mult();
  const income = () => Math.max(opt.startIncome, hRate() * hEnergy(lv));

  interface Choice { what: string; cost: number; gain: number; apply: () => void; must?: boolean }
  const choices = (): Choice[] => {
    const out: Choice[] = [];
    const s = stage(), r = ratio(), m = mult() * hEnergy(lv);
    // 판을 넓힌다: 노드 값 + 새로 생긴 구역을 판 전체 복사로 채우는 값
    if (s < MAX_STAGE) {
      const id = `expand_${s + 1}`, more = zones(s + 1) - zones(s);
      out.push({ what: NODE[id].name, cost: stepCost(lv, id) + more * zonePrice(lv, r), gain: more * lines(lv, r) * m, apply: () => { lv = buyChain(lv, id); } });
    }
    // 장치 한도: 모든 1단 구역에 줄이 는다. 늘어난 장치 값까지 (판 전체 복사로 다시 깐다)
    if (levelOf(lv, 'device_limit_3') < NODE.device_limit_3.maxLevel) {
      const next = buyChain(lv, 'device_limit_3'), more = lines(next, r) - lines(lv, r);
      out.push({ what: `장치 한도 III Lv.${levelOf(lv, 'device_limit_3') + 1}`, cost: stepCost(lv, 'device_limit_3') + zones(s) * (zonePrice(next, r) - zonePrice(lv, r)), gain: zones(s) * more * m, apply: () => { lv = next; } });
    }
    // 생산량: 쿼크 · 전자를 한 레벨씩 같이 (둘 다 올라야 수소가 는다)
    const q = levelOf(lv, 'quark_production');
    if (q < NODE.quark_production.maxLevel) {
      let cost = energyCost(lv, 'quark_production') + energyCost(lv, 'electron_production') + chainCost(lv, 'recipe_helium');
      const rec = recipeFor(lv, 'quark_production');
      if (rec) cost += chainCost(lv, rec);
      out.push({
        what: `생산량 Lv.${q + 1}`, cost, gain: income() * 9,
        apply: () => { if (rec) lv = buyChain(lv, rec); lv = buyChain(lv, 'recipe_helium'); lv = buyChain(buyChain(lv, 'quark_production'), 'electron_production'); },
      });
    }
    for (const id of ENERGY_NODES) {
      if (levelOf(lv, id) >= NODE[id].maxLevel) continue;
      const next = { ...lv, [id]: levelOf(lv, id) + 1 };
      out.push({ what: `${NODE[id].name} Lv.${levelOf(lv, id) + 1}`, cost: stepCost(lv, id), gain: hRate() * (hEnergy(next) - hEnergy(lv)), apply: () => { lv = buyChain(lv, id); } });
    }
    // 항성 조립기: 공간 확장 9 + 철 조합법 뒤. 사면 수소를 붓기 시작한다
    if (!hasStar && levelOf(lv, 'expand_9')) {
      // 태양은 천체 사슬의 마지막이다. 봇은 사슬(앞 천체 13개)을 따로 세지 않고 확장 9 뒤 바로 태양 설계도를 놓는다 (PRD 11.5)
      out.push({ what: '태양 설계도', cost: 0, gain: 0, must: true, apply: () => { hasStar = true; } });
    }
    return out;
  };

  const LIMIT = opt.start + 3600 * 24 * 365 * 1000;
  let steps = 0;
  while (star < STAR_GOAL && t < LIMIT && steps++ < 20000) {
    const inc = income();
    const cs = choices();
    const score = (c: Choice) => (c.must ? Math.max(0, c.cost - energy) / inc : Math.max(0, c.cost - energy) / inc + c.cost / Math.max(c.gain, 1e-300));
    const pick = cs.filter((c) => c.must || c.gain > 0).sort((a, b) => score(a) - score(b))[0];
    const wait = pick ? Math.max(0, pick.cost - energy) / inc : Infinity;
    const fill = hasStar ? (STAR_GOAL - star) / Math.max(hRate(), 1e-300) : Infinity;
    if (!pick && !hasStar) break;
    if (fill <= wait) { t += fill; star = STAR_GOAL; log.push({ t, what: '태양 완성', income: inc }); break; }
    t += wait;
    energy += wait * inc;
    if (hasStar) star += wait * hRate();
    energy -= pick!.cost;
    pick!.apply();
    log.push({ t, what: pick!.what, income: income() });
  }
  return { log, end: star >= STAR_GOAL ? t : null, levels: lv, hRate: hRate() };
}

it('장기 페이스: 공간 확장 2 부터 태양까지', () => {
  const r = longPace({ start: 780, startIncome: 15 });
  const lines = r.log.map((x) => `${clock(x.t).padStart(14)}  ${x.what.padEnd(16)} 수입 ${x.income.toExponential(2)} E/초`);
  report('장기 페이스 (공간 확장 2 → 태양)', [
    ...lines,
    '',
    r.end ? `태양 완성: ${clock(r.end)}` : `태양에 닿지 못함. 마지막 초당 수소 ${r.hRate.toExponential(2)}`,
  ]);
  expect(r.log.length).toBeGreaterThan(0);
}, 600000);
