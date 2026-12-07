// 자동 구간의 정상 상태 흐름. 장치를 "가동률 0 ~ 1 로 도는 유닛" 으로 바꿔 선마다 초당 흐름을 구한다.

/** 상한이 없다는 뜻으로 쓰는 값. Infinity 는 0 과 곱하면 NaN 이 된다 */
export const BIG = 1e90;

export interface Unit {
  /** 가동률 1 일 때 초당 필요량. 재료가 여럿이면 모두 있어야 돈다 */
  needs: number[];
  /** 가동률 1 일 때 초당 산출. 0 이면 받기만 한다 */
  out: number;
  /** 가동률 상한 */
  max: number;
  /** 보관함: 들어온 만큼 + stock 을 내보낸다 */
  store?: { stock: number };
}
export interface Edge { from: number; to: number; need: number }
export interface Flow { act: number[]; flow: number[]; could: number[]; looped: boolean[] }

/** total 을 want 를 넘지 않게 똑같이 나눈다. 막힌 몫은 나머지로 간다 (PRD 5.4) */
export function share(total: number, want: number[]): number[] {
  const order = want.map((_, i) => i).sort((a, b) => want[a] - want[b]);
  const res = new Array<number>(want.length);
  let left = total;
  order.forEach((i, k) => {
    const x = Math.min(want[i], left / (order.length - k));
    res[i] = x;
    left = Math.max(0, left - x);
  });
  return res;
}
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

export function solve(units: Unit[], edges: Edge[]): Flow {
  const n = units.length;
  const outs: number[][] = units.map(() => []);
  const ins: number[][][] = units.map((u) => (u.needs.length ? u.needs.map(() => []) : [[]]));
  const looped = edges.map(() => false);
  edges.forEach((e, i) => outs[e.from].push(i));

  // 고리를 닫는 선은 흐르지 않는다. 남은 선으로 위상 순서를 만든다
  const state = new Uint8Array(n);
  const order: number[] = [];
  const visit = (v: number) => {
    state[v] = 1;
    for (const e of outs[v]) {
      const t = edges[e].to;
      if (state[t] === 1) looped[e] = true;
      else if (state[t] === 0) visit(t);
    }
    state[v] = 2;
    order.push(v);
  };
  for (let v = 0; v < n; v++) if (!state[v]) visit(v);
  order.reverse();
  for (let v = 0; v < n; v++) outs[v] = outs[v].filter((e) => !looped[e]);
  edges.forEach((e, i) => { if (!looped[i]) ins[e.to][e.need].push(i); });

  const want = edges.map((e) => units[e.to].needs[e.need]);
  const take = edges.map(() => 0);
  const could = edges.map(() => 0);

  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    // 앞으로: 낼 수 있는 양을 나눈다
    for (const v of order) {
      const u = units[v];
      if (!outs[v].length) continue;
      let pot: number;
      if (u.store) pot = Math.min(BIG, u.store.stock + sum(ins[v][0].map((e) => take[e])));
      else {
        let a = u.max;
        for (let k = 0; k < u.needs.length; k++) a = Math.min(a, sum(ins[v][k].map((e) => could[e])) / u.needs[k]);
        pot = a * u.out;
      }
      const w = outs[v].map((e) => want[e]);
      const got = share(pot, w);
      outs[v].forEach((e, i) => {
        if (Math.abs(got[i] - take[e]) > 1e-10 * Math.max(got[i], take[e])) moved = true;
        take[e] = got[i];
        // 이 선이 끝없이 원한다면 받을 수 있는 양
        if (outs[v].length === 1) could[e] = pot;
        else if (got[i] < w[i]) could[e] = got[i];
        else { const w2 = w.slice(); w2[i] = BIG; could[e] = share(pot, w2)[i]; }
      });
    }
    if (iter > 0 && !moved) break;
    // 뒤로: 실제로 쓸 수 있는 만큼만 원한다
    for (let o = order.length - 1; o >= 0; o--) {
      const v = order[o], u = units[v];
      if (!u.needs.length || u.store) continue;
      const down = u.out > 0 ? Math.min(u.max, sum(outs[v].map((e) => want[e])) / u.out) : u.max;
      const ratio = u.needs.map((r, k) => sum(ins[v][k].map((e) => could[e])) / r);
      u.needs.forEach((r, k) => {
        const es = ins[v][k];
        if (!es.length) return;
        let a = down;
        for (let j = 0; j < ratio.length; j++) if (j !== k) a = Math.min(a, ratio[j]);
        const total = r * a;
        const c = es.map((e) => could[e]);
        const pull = share(total, c);
        const rest = Math.max(0, total - sum(pull)) / es.length;
        es.forEach((e, i) => {
          const next = pull[i] + rest;
          want[e] = iter > 25 ? (want[e] + next) / 2 : next;
        });
      });
    }
  }

  // 마무리: 앞에서부터 한 번 훑어 들어온 것보다 많이 내보내지 않게 한다
  const act = units.map(() => 0);
  const flow = take.slice();
  for (const v of order) {
    const u = units[v];
    const planned = sum(outs[v].map((e) => flow[e]));
    let real: number;
    if (u.store) real = Math.min(planned, u.store.stock + sum(ins[v][0].map((e) => flow[e])));
    else {
      let a = u.max;
      u.needs.forEach((r, k) => { a = Math.min(a, sum(ins[v][k].map((e) => flow[e])) / r); });
      if (u.out > 0) a = Math.min(a, planned / u.out);
      act[v] = a;
      real = a * u.out;
    }
    if (planned > 0 && real < planned) for (const e of outs[v]) flow[e] *= real / planned;
  }
  return { act, flow, could, looped };
}
