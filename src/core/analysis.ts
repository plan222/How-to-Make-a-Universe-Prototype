import { BASIC_STORAGE_CAP, GEN_RES, MADE, RECIPES, energyOf, STAR_GOAL, isManual, type Amounts, type Res, type Stats } from './data';
import { isResult, isStore, links, outPick, resultId, resultPort, supplyId, supplyPort, type Design, type Grid, type Link } from './design';
import { BIG, solve, type Edge, type Unit } from './solver';

/** 장치가 초당 일으키는 일 */
export interface Effects {
  energy: number;
  made: Amounts;
  voidIn: Amounts;
  voidOut: Amounts;
  stored: Amounts;
  /** 천체 조립기로 들어가는 초당 재료. 판에 하나뿐이라 그냥 더한다 */
  cel: Amounts;
}
export const noEffects = (): Effects => ({ energy: 0, made: {}, voidIn: {}, voidOut: {}, stored: {}, cel: {} });
export function addAmounts(to: Amounts, from: Amounts, k: number) {
  for (const r in from) { const v = from[r as Res]! * k; if (v !== 0) to[r as Res] = (to[r as Res] ?? 0) + v; }
}
export function addEffects(to: Effects, f: Effects, k: number) {
  to.energy += f.energy * k;
  addAmounts(to.made, f.made, k); addAmounts(to.voidIn, f.voidIn, k);
  addAmounts(to.voidOut, f.voidOut, k); addAmounts(to.stored, f.stored, k); addAmounts(to.cel, f.cel, k);
}

/** out: 결과구 셋을 합친 초당 산출, outs: 결과구마다 */
export interface Mode { needs: { port: number; res: Res; rate: number }[]; out: number; outs: number[]; fx: Effects }
/** 구역을 밖에서 본 모습. 안을 다시 돌리지 않는다 (PRD 6.7).
 *  outRes: 대표 결과물 (첫 결과구, 없으면 처음 쓰는 결과구), outsRes: 결과구 셋이 내는 자원 */
export interface Analysis { outRes: Res | null; outsRes: (Res | null)[]; modes: Mode[]; grid: GridResult }

export type Reason = 'ok' | 'noOutput' | 'noRecipe' | 'noRes' | 'short' | 'blocked' | 'voidFull' | 'voidEmpty' | 'empty' | 'noInput';
export interface CellStatus {
  act: number;
  reason: Reason;
  short?: { res: Res; need: number; got: number };
  ins: { res: Res; rate: number }[];
  out: { res: Res; rate: number } | null;
}
export interface LinkStatus extends Link { res: Res | null; flow: number; bad: null | 'mixed' | 'unused' | 'loop' }
export interface GridResult {
  cells: (CellStatus | null)[];
  links: LinkStatus[];
  fx: Effects;
  /** 칸마다 일으킨 일 (메인 판에서 보관함 · 항성에 나눠 넣으려고) */
  cellFx: (Effects | null)[];
  /** 대표 결과 (outRes 와 같은 결과구) */
  out: { res: Res; rate: number } | null;
  /** 결과구 셋 */
  outs: ({ res: Res; rate: number } | null)[];
  supply: number[];
  /** 낱개로 들어와 있던 재료를 쓴 속도: 칸 → 키 → 초당 */
  bufUse: Map<number, Record<string, number>>;
}

/** celWants: 천체 조립기가 아직 받는 재료 (다 찬 재료는 막힌다, PRD 11.3) */
export interface Env extends Stats { voidFull: boolean; celWants: readonly Res[] }
/** 메인 판에서만 있는 것 */
export interface MainInput {
  dt: number;
  /** 칸 → 보관함 내용물 */
  store(cell: number): Amounts;
  /** 칸 → 낱개로 받아 둔 재료 (자원 이름 → 개수) */
  buf(cell: number): Record<string, number>;
  /** 수동 조립기가 지금 자동 흐름에서 받을 수 있는 초당 양 */
  manualWants(cell: number): Amounts;
  voidStock: Amounts;
  voidRoom: number;
  /** 칸 → 클릭 가속 배율 (1 이면 없음) */
  surge?(cell: number): number;
}

const SUPPLY_MAX = 1e75;
const UNBOUNDED = 1e70;

const envKey = (env: Env) => `${env.quark_production},${env.electron_production},${env.assembly_ratio},${env.void_io_speed},${env.voidFull},${env.special_zone},${env.celWants.join()},${MADE.map((r) => env[`energy_${r}`]).join()}`;
/** 구역 한 벌에만 걸린 클릭 가속 (ROADMAP B121). 설계는 여러 구역이 나눠 쓰므로, 가속이 걸린 구역만 따로 다시 구한다.
 *  surge: 이 격자의 칸 → 배율, inner: 이 격자의 구역 칸 → 그 안쪽 */
export interface Override { surge: Map<number, number>; inner: Map<number, Override> }
const overKey = (o: Override): string =>
  `${[...o.surge].sort((a, b) => a[0] - b[0]).map(([c, k]) => `${c}*${k}`).join(',')}[${[...o.inner].sort((a, b) => a[0] - b[0]).map(([c, x]) => `${c}:${overKey(x)}`).join(';')}]`;
let overCache = new Map<string, WeakMap<Design, Analysis>>();

let caches = new Map<string, WeakMap<Design, Analysis>>();
/** closed: 막힌 결과구 (비트 0 · 1 · 2, true 면 모두). 바깥에서 이어 받지 않은 결과구로는 아무것도 나가지 못한다. 그리로만 가던 장치만 멈추고 나머지는 돈다 */
export function analyze(d: Design, env: Env, closed: boolean | number = 0, over?: Override): Analysis {
  closed = closed === true ? 7 : closed === false ? 0 : closed;
  if (over && (over.surge.size || over.inner.size)) {
    // 가속이 걸린 구역 한 벌: 가속 모양마다 따로 기억한다 (가속은 몇 초 · 몇 벌뿐이다)
    const key = `${closed},${envKey(env)}|${overKey(over)}`;
    let cache = overCache.get(key);
    if (!cache) {
      if (overCache.size > 64) overCache = new Map();
      overCache.set(key, (cache = new WeakMap()));
    }
    let hit = cache.get(d);
    if (!hit) cache.set(d, (hit = compute(d, env, closed, over)));
    return hit;
  }
  const key = `${closed},${envKey(env)}`;
  let cache = caches.get(key);
  if (!cache) {
    if (caches.size > 8) caches = new Map();
    caches.set(key, (cache = new WeakMap()));
  }
  let hit = cache.get(d);
  if (!hit) cache.set(d, (hit = compute(d, env, closed)));
  return hit;
}

function compute(d: Design, env: Env, closed: number, over?: Override): Analysis {
  const all = d.supply.map((r) => (r ? SUPPLY_MAX : 0));
  const full = evaluate(d, env, all, undefined, closed, over);
  // 항성 · 보관함으로 곧장 흘러가는 공급은 끝없이 먹는다. 나머지 장치의 가동률과 엮지 않고 따로 흐르게 한다
  const open = [0, 1, 2].filter((p) => full.supply[p] > UNBOUNDED);
  const outRes = full.out?.res ?? null, outsRes = full.outs.map((o) => o?.res ?? null);
  const rates = (g: GridResult) => g.outs.map((o) => o?.rate ?? 0);
  const toMode = (g: GridResult, ports: number[]): Mode => ({
    needs: ports.filter((p) => g.supply[p] > 0).map((p) => ({ port: p, res: d.supply[p]!, rate: g.supply[p] })),
    out: rates(g).reduce((a, b) => a + b, 0), outs: rates(g), fx: g.fx,
  });
  if (!open.length) return { outRes, outsRes, modes: [toMode(full, [0, 1, 2])], grid: full };
  const base = evaluate(d, env, all.map((x, p) => (open.includes(p) ? 0 : x)), undefined, closed, over);
  const modes = [toMode(base, [0, 1, 2])];
  for (const p of open) {
    const g = evaluate(d, env, all.map((x, q) => (open.includes(q) && q !== p ? 0 : x)), undefined, closed, over);
    const fx = noEffects();
    addEffects(fx, g.fx, 1);
    addEffects(fx, base.fx, -1);
    const outs = rates(g).map((x, k) => Math.max(0, x - rates(base)[k]));
    modes.push({ needs: [{ port: p, res: d.supply[p]!, rate: g.supply[p] }], out: outs.reduce((a, b) => a + b, 0), outs, fx });
  }
  return { outRes, outsRes, modes, grid: base };
}

/** 장치가 내는 자원 */
export function outResAt(g: Grid, i: number, env: Env, store?: (c: number) => Amounts, seen: number[] = [], out?: number): Res | null {
  if (i < 0) return g.supply?.[supplyPort(i)] ?? null;
  const d = g.cells[i];
  if (!d) return null;
  if (GEN_RES[d.kind]) return GEN_RES[d.kind]!;
  if (d.kind === 'assembler') return d.recipe ?? null;
  if (d.kind === 'void_out') return d.res ?? null;
  if (d.kind === 'zone') { const a = analyze(d.design!, env); return out === undefined ? a.outRes : a.outsRes[out] ?? null; }
  if (d.kind === 'storage') {
    if (!seen.includes(i)) for (const l of links(g).filter((x) => x.to === i)) { const r = outResAt(g, l.from, env, store, [...seen, i]); if (r) return r; }
    if (store) { const s = store(i); for (const r in s) if (s[r as Res]! > 0) return r as Res; }
  }
  return null;
}

/** 격자 하나의 흐름을 구한다. supply 는 공급구마다 들어올 수 있는 초당 양 */
export function evaluate(g: Grid, env: Env, supply: number[] = [0, 0, 0], main?: MainInput, closed = 0, over?: Override): GridResult {
  const units: Unit[] = [];
  const meta: { cell: number; fx?: Effects; needs?: { port: number; res: Res }[]; buf?: string }[] = [];
  const edges: Edge[] = [];
  const edgeLink: number[] = [];
  const unitsOf: number[][] = g.cells.map(() => []);
  // 조립기는 가속된 장치에서 재료를 받으면 그 배율만큼 처리량 상한이 풀린다 (보관함을 거쳐도). 재료가 늘지 않으면 더 만들지 않는다
  const into = new Map<number, number[]>();
  // 칸의 클릭 가속 배율: 판은 장치마다(main), 구역 한 벌은 over 로 받는다
  const surgeK = (c: number) => Math.max(main?.surge?.(c) ?? 1, over?.surge.get(c) ?? 1);
  if (main?.surge || over?.surge.size) for (const l of links(g)) if (l.from >= 0 && l.to >= 0) into.set(l.to, [...(into.get(l.to) ?? []), l.from]);
  const eff = new Map<number, number>();
  const surgeAt = (i: number, seen = new Set<number>()): number => {
    if (eff.has(i)) return eff.get(i)!;
    let k = surgeK(i);
    const kind = g.cells[i]?.kind;
    if ((kind === 'assembler' || kind === 'storage') && !seen.has(i)) { seen.add(i); for (const f of into.get(i) ?? []) k = Math.max(k, surgeAt(f, seen)); }
    eff.set(i, k);
    return k;
  };
  const add = (cell: number, u: Unit, m: Omit<(typeof meta)[number], 'cell'> = {}) => {
    // 클릭 가속 중인 칸은 받는 양 · 내는 양 · 일으키는 일이 모두 배율만큼
    const k = cell >= 0 && m.buf === undefined ? (g.cells[cell]?.kind === 'assembler' ? surgeAt(cell) : surgeK(cell)) : 1;
    if (k !== 1) {
      u = { ...u, needs: u.needs.map((x) => x * k), out: u.out * k };
      if (m.fx) { const fx = noEffects(); addEffects(fx, m.fx, k); m = { ...m, fx }; }
    }
    units.push(u); meta.push({ cell, ...m });
    if (cell >= 0 && m.buf === undefined) unitsOf[cell].push(units.length - 1);
    return units.length - 1;
  };
  const resAt = g.cells.map((_, i) => outResAt(g, i, env, main?.store));
  // 특화 구역: 생성기 한 종류만 둔 1단 구역은 생성기 생산량이 두 배 (PRD 11.7)
  const gens = new Set(g.cells.filter((c) => c && GEN_RES[c.kind] && !isManual(c.kind)).map((c) => c!.kind));
  const special = env.special_zone > 0 && g.tier === 1 && gens.size === 1 && !g.cells.some((c) => c?.kind === 'assembler' || c?.kind === 'celestial') ? 2 : 1;
  // 보관함은 자원마다 유닛 하나: 들어온 것 + 담긴 것을 그 자원을 고른 출력으로 내보낸다
  const storeUnits = new Map<string, number>();
  const storeUnit = (i: number, r: Res) => {
    let u = storeUnits.get(`${i},${r}`);
    if (u === undefined) {
      u = add(i, { needs: [BIG], out: 0, max: 1, store: { stock: main ? main.store(i)[r] ?? 0 : 0 } }, { needs: [{ port: -1, res: r }] });
      storeUnits.set(`${i},${r}`, u);
    }
    return u;
  };
  // 결과를 이어 받는 곳이 없는 결과구는 막은 채로 본다
  const sends = new Set(links(g).filter((l) => !isResult(l.to) || !(closed & (1 << resultPort(l.to)))).map((l) => `${l.from},${l.out ?? 0}`));
  const zoneOf = (i: number) => analyze(g.cells[i]!.design!, env, [0, 1, 2].reduce((m, p) => (sends.has(`${i},${p}`) ? m : m | (1 << p)), 0), over?.inner.get(i));
  /** 구역의 결과구마다 내보내는 유닛 */
  const zoneOut = new Map<string, number[]>();

  // 공허주머니에서 꺼내려는 양이 들어 있는 양보다 많으면 모두 같은 비율로 줄인다
  const draw: Amounts = {};
  let pour = 0;
  if (main) g.cells.forEach((d, i) => {
    if (d?.kind === 'void_out' && d.res) addAmounts(draw, { [d.res]: env.void_io_speed }, 1);
    if (d?.kind === 'void_in') pour += env.void_io_speed;
    if (d?.design) for (const m of zoneOf(i).modes) addAmounts(draw, m.fx.voidOut, 1);
  });
  const drawLimit = (a: Amounts) => {
    let k = 1;
    if (main) for (const r in a) if (draw[r as Res]! > 0) k = Math.min(k, (main.voidStock[r as Res] ?? 0) / 0.5 / draw[r as Res]!);
    return k;
  };
  const pourLimit = main ? Math.min(1, main.voidRoom / 0.5 / Math.max(pour, 1e-9)) : env.voidFull ? 0 : 1;

  g.cells.forEach((d, i) => {
    if (!d) return;
    const fx = noEffects();
    switch (d.kind) {
      case 'gen_up': case 'gen_down': case 'gen_electron':
        add(i, { needs: [], out: (d.kind === 'gen_electron' ? env.electron_production : env.quark_production) * special, max: 1 }, { fx });
        break;
      case 'assembler': {
        if (!d.recipe) break;
        const rate = env.assembly_ratio * Math.max(env.quark_production, env.electron_production);
        const r = Object.entries(RECIPES[d.recipe]!) as [Res, number][];
        fx.made[d.recipe] = rate;
        fx.energy = rate * energyOf(env, d.recipe);
        add(i, { needs: r.map(([, n]) => n * rate), out: rate, max: 1 }, { fx, needs: r.map(([res]) => ({ port: -1, res })) });
        break;
      }
      case 'void_out':
        if (!d.res) break;
        fx.voidOut[d.res] = env.void_io_speed;
        add(i, { needs: [], out: env.void_io_speed, max: drawLimit(fx.voidOut) }, { fx });
        break;
      case 'void_in': add(i, { needs: [env.void_io_speed], out: 0, max: pourLimit }); break;
      case 'storage': if (resAt[i]) storeUnit(i, resAt[i]!); break;
      case 'manual_storage': {
        const room = main ? BASIC_STORAGE_CAP - Object.values(main.store(i)).reduce((s, x) => s + x, 0) : 0;
        add(i, { needs: [Math.max(1e-9, room / (main?.dt ?? 1))], out: 0, max: room > 1e-6 ? 1 : 0 });
        break;
      }
      case 'celestial': for (const r of env.celWants) add(i, { needs: [BIG], out: 0, max: 1 }, { needs: [{ port: -1, res: r }] }); break;
      case 'manual_assembler': {
        const w = main?.manualWants(i) ?? {};
        for (const r in w) if (w[r as Res]! > 0) add(i, { needs: [w[r as Res]!], out: 0, max: 1 }, { needs: [{ port: -1, res: r as Res }] });
        break;
      }
      case 'zone':
        for (const m of zoneOf(i).modes) {
          if (!m.out && !m.needs.length && !m.fx.energy && !Object.keys(m.fx.cel).length && !Object.keys(m.fx.stored).length && !Object.keys(m.fx.voidIn).length) continue;
          const ports = [0, 1, 2].filter((p) => m.outs[p] > 0);
          const u = add(i, { needs: m.needs.map((x) => x.rate), out: m.out, max: drawLimit(m.fx.voidOut) }, { fx: m.fx, needs: m.needs });
          const tag = (p: number, v: number) => { const k = `${i},${p}`; zoneOut.set(k, [...(zoneOut.get(k) ?? []), v]); };
          if (ports.length <= 1) { tag(ports[0] ?? 0, u); continue; }
          // 결과구가 여럿이면 몫마다 나눠 내보내는 유닛을 단다
          for (const p of ports) {
            const v = add(i, { needs: [m.outs[p]], out: m.outs[p], max: 1 });
            edges.push({ from: u, to: v, need: 0 }); edgeLink.push(-2);
            tag(p, v);
          }
        }
        break;
    }
  });
  const supplyUnit = supply.map((s, p) => (g.supply?.[p] && s > 0 ? add(supplyId(p), { needs: [], out: s, max: 1 }) : -1));
  const resultUnit = [0, 1, 2].map((p) => (g.tier !== undefined ? add(resultId(p), { needs: [BIG], out: 0, max: closed & (1 << p) ? 0 : 1 }) : -1));

  /** 받는 쪽에서 이 자원을 쓰는 유닛 */
  const target = (to: number, port: number, res: Res): [number, number] | null => {
    if (isResult(to)) return [resultUnit[resultPort(to)], 0];
    const d = g.cells[to]!;
    if (d.kind === 'void_in' || d.kind === 'manual_storage') return [unitsOf[to][0], 0];
    if (d.kind === 'storage') return [storeUnit(to, res), 0];
    for (const u of unitsOf[to]) {
      const k = meta[u].needs?.findIndex((n) => n.res === res && (d.kind !== 'zone' || n.port === port)) ?? -1;
      if (k >= 0) return [u, k];
    }
    return null;
  };

  // 입력 하나에는 한 종류만. 먼저 이은 쪽이 차지한다.
  // 공허주머니 입구 · 보관함 · 천체 조립기는 예외 (PRD 5.4)
  const portRes = new Map<string, Res>();
  const linkRes = (l: Link) => (l.from >= 0 ? outPick(g.cells[l.from]!, l.out) : null)
    ?? (l.from >= 0 && g.cells[l.from]!.kind === 'zone' ? outResAt(g, l.from, env, undefined, [], l.out ?? 0) : resAt[l.from] ?? outResAt(g, l.from, env));
  const ls: LinkStatus[] = links(g).map((l) => ({ ...l, res: linkRes(l), flow: 0, bad: null }));
  const mixes = (k: string | undefined) => k === 'void_in' || k === 'manual_storage' || k === 'storage' || k === 'celestial';
  const order = ls.map((_, i) => i);
  for (const li of order) {
    const s = ls[li], res = s.res;
    if (!res) continue;
    const dst = s.to >= 0 ? g.cells[s.to]! : null;
    const key = `${s.to},${s.port}`;
    if (!mixes(dst?.kind) && (portRes.get(key) ?? res) !== res) { s.bad = 'mixed'; continue; }
    // 낱개는 tickManual 이 나른다. 입력을 차지하는 것은 같다
    if (s.from >= 0 && isManual(g.cells[s.from]!.kind)) { portRes.set(key, res); continue; }
    const t = target(s.to, s.port, res);
    if (!t) {
      if (dst && dst.kind !== 'manual_assembler' && !(dst.kind === 'assembler' && !dst.recipe)) s.bad = 'unused';
      continue;
    }
    portRes.set(key, res);
    const fk = s.from >= 0 ? g.cells[s.from]!.kind : null;
    const froms = s.from >= 0 ? (fk === 'storage' ? [storeUnit(s.from, res)] : fk === 'zone' ? zoneOut.get(`${s.from},${s.out ?? 0}`) ?? [] : unitsOf[s.from]) : [supplyUnit[supplyPort(s.from)]].filter((u) => u >= 0);
    for (const u of froms) { edges.push({ from: u, to: t[0], need: t[1] }); edgeLink.push(li); }
  }

  // 낱개로 받아 둔 재료도 흐름에 보탠다
  if (main) g.cells.forEach((d, i) => {
    if (d?.kind !== 'assembler') return;
    const b = main.buf(i);
    for (const k in b) {
      if (!(b[k] > 0)) continue;
      const t = target(i, -1, k as Res);
      if (!t) continue;
      const u = add(i, { needs: [], out: b[k] / main.dt, max: 1 }, { buf: k });
      edges.push({ from: u, to: t[0], need: t[1] }); edgeLink.push(-1);
    }
  });

  const f = solve(units, edges);
  const result: GridResult = {
    cells: g.cells.map(() => null), links: ls, fx: noEffects(), cellFx: g.cells.map(() => null),
    out: null, outs: [null, null, null], supply: [0, 0, 0], bufUse: new Map(),
  };
  // resultUnit 처럼 칸이 없는 유닛은 음수 칸을 쓴다
  const cellIn: Amounts[] = g.cells.map(() => ({}));
  const cellOut = g.cells.map(() => 0);
  const cellOutRes: Amounts[] = g.cells.map(() => ({}));
  const couldIn = units.map((u) => u.needs.map(() => 0));
  edges.forEach((e, k) => {
    const li = edgeLink[k], x = f.flow[k];
    couldIn[e.to][e.need] += f.could[k];
    const toCell = meta[e.to].cell;
    if (li === -2) return;
    if (li < 0) {
      const m = meta[e.from];
      const o = result.bufUse.get(m.cell) ?? {};
      o[m.buf!] = (o[m.buf!] ?? 0) + x;
      result.bufUse.set(m.cell, o);
    } else {
      const l = ls[li];
      if (f.looped[k]) l.bad = 'loop';
      l.flow += x;
      if (toCell >= 0) addAmounts(cellIn[toCell], { [l.res!]: x }, 1);
      else { const p = resultPort(toCell), o = result.outs[p]; if (x > 0 || !o) result.outs[p] = { res: l.res!, rate: (o?.rate ?? 0) + x }; }
      if (l.from >= 0) { cellOut[l.from] += x; addAmounts(cellOutRes[l.from], { [l.res!]: x }, 1); }
      else result.supply[supplyPort(l.from)] += x;
    }
  });

  // 대표 결과: 첫 결과구, 없으면 처음 쓰는 결과구
  result.out = result.outs[0] ?? result.outs.find((o) => o) ?? null;
  const linkedOut = new Set(ls.filter((l) => !l.bad).map((l) => l.from));
  g.cells.forEach((d, i) => {
    if (!d) return;
    const fx = noEffects();
    const us = unitsOf[i];
    for (const u of us) if (meta[u].fx) addEffects(fx, meta[u].fx!, f.act[u]);
    if (d.kind === 'void_in') addAmounts(fx.voidIn, cellIn[i], 1);
    if (d.kind === 'manual_storage') addAmounts(fx.stored, cellIn[i], 1);
    if (d.kind === 'celestial') addAmounts(fx.cel, cellIn[i], 1);
    if (d.kind === 'storage') {
      addAmounts(fx.stored, cellIn[i], 1);
      addAmounts(fx.stored, cellOutRes[i], -1);
      // 들어온 만큼 그대로 나간 것은 반올림 오차만 남는다
      for (const r in fx.stored) if (!main && fx.stored[r as Res]! < 1e-9 * (cellIn[i][r as Res] ?? 0)) delete fx.stored[r as Res];
    }
    result.cellFx[i] = fx;
    addEffects(result.fx, fx, 1);

    const st: CellStatus = {
      act: us.length ? Math.max(...us.map((u) => f.act[u])) : 0, reason: 'ok',
      ins: (Object.entries(cellIn[i]) as [Res, number][]).filter(([, r]) => r > 0).map(([res, rate]) => ({ res, rate })),
      out: resAt[i] ? { res: resAt[i]!, rate: cellOut[i] } : null,
    };
    result.cells[i] = st;
    if (isManual(d.kind)) return;
    if (d.kind === 'storage') { st.act = st.ins.length || cellOut[i] > 0 ? 1 : 0; return; }
    if (d.kind === 'assembler' && !d.recipe) st.reason = 'noRecipe';
    else if (d.kind === 'void_out' && !d.res) st.reason = 'noRes';
    else if (d.kind === 'zone' && !us.length) st.reason = 'empty';
    else if (d.kind === 'void_in' || d.kind === 'celestial') {
      if (d.kind === 'void_in' && pourLimit < 0.01) st.reason = 'voidFull';
      else if (!st.ins.length) st.reason = 'noInput';
      st.act = st.ins.length ? 1 : 0;
    } else if (us.some((u) => units[u].out > 0) && !linkedOut.has(i)) st.reason = 'noOutput';
    else {
      for (const u of us) units[u].needs.forEach((r, k) => {
        const got = couldIn[u][k];
        if (got < r * 0.999 && (!st.short || got / r < st.short.got / st.short.need)) st.short = { res: meta[u].needs![k].res, need: r, got };
      });
      // 끝없이 먹는 공급(항성 · 보관함행)은 모자란 것이 아니다
      if (st.short && st.short.need > UNBOUNDED) st.short = undefined;
      if (st.short) st.reason = 'short';
      else if (d.kind === 'void_out' && main && drawLimit({ [d.res!]: 1 }) < 0.01) st.reason = 'voidEmpty';
      else if (st.act < 1e-6 && us.some((u) => units[u].out > 0)) st.reason = 'blocked';
    }
  });
  return result;
}

export const REASON_TEXT: Record<Exclude<Reason, 'ok' | 'short'>, string> = {
  noOutput: '출력이 이어지지 않음', noRecipe: '조합법을 고르지 않음', noRes: '꺼낼 자원을 고르지 않음',
  blocked: '받는 쪽이 막혀 있음', voidFull: '공허주머니가 가득 참', voidEmpty: '공허주머니에 그 자원이 없음',
  empty: '안이 비어 있음', noInput: '들어오는 것이 없음',
};
export const starPercent = (h: number) => Math.min(100, (h / STAR_GOAL) * 100);
export { isStore };

/** 구역이 주로 만드는 것: 결과물, 없으면 가장 뒤 단계의 생산물 (이름 · 꼬리표) */
export function mainProduct(d: Design, env: Env): Res | null {
  const a = analyze(d, env);
  if (a.outRes) return a.outRes;
  const made = a.modes[0]?.fx.made ?? {};
  for (let k = MADE.length - 1; k >= 0; k--) if ((made[MADE[k]] ?? 0) > 0) return MADE[k];
  return null;
}
