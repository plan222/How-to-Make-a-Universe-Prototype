import { PRICE, zoneSize, type Kind, type Res } from './data';

/** 변: 0 북 · 1 동 · 2 남 · 3 서 */
export type Side = 0 | 1 | 2 | 3;

/** 장치 하나의 설계. 바꾸지 않고 새로 만들어 쓴다 */
export interface Device {
  readonly kind: Kind;
  readonly rot: number;
  readonly recipe?: Res;
  /** 공허주머니 출구가 꺼낼 자원 */
  readonly res?: Res;
  /** 구역 안의 배치 */
  readonly design?: Design;
  /** 구역에 붙인 이름. 없으면 결과물로 짓는다 */
  readonly name?: string;
}
export interface Wire { readonly from: number; readonly to: number; readonly port: number }
export interface Grid {
  readonly size: number;
  readonly cells: readonly (Device | null)[];
  readonly wires: readonly Wire[];
  readonly tier?: number;
  readonly supply?: readonly (Res | null)[];
}
/** 구역 안의 배치. tier 는 N단 구역의 N. intern 을 거쳐 내용이 같으면 같은 객체다 */
export interface Design extends Grid { readonly tier: number; readonly supply: readonly (Res | null)[] }

export const RESULT = -1;
/** 공급구 p 를 Wire.from 으로 쓸 때의 값. p 는 장치의 입력 포트 번호와 같다 */
export const supplyId = (p: number) => -1 - p - 1;
export const supplyPort = (from: number) => -from - 2;

/** 입력 포트 0 · 1 · 2 = 12시 · 6시 · 9시 */
const PORT_SIDE = [0, 2, 3];
export const portSide = (d: Device, port: number) => ((PORT_SIDE[port] + d.rot) % 4) as Side;
export const outSide = (d: Device) => ((1 + d.rot) % 4) as Side;

export function inPorts(d: Device): number[] {
  switch (d.kind) {
    case 'manual_assembler': case 'assembler': return [0, 1, 2];
    case 'void_in': case 'storage': case 'manual_storage': case 'star': return [2];
    case 'zone': return [0, 1, 2].filter((p) => d.design!.supply[p]);
    default: return [];
  }
}
export const hasOutput = (d: Device) => d.kind !== 'void_in' && d.kind !== 'star';

// ── 같은 설계는 같은 객체로 ─────────────────────────
const pool = new Map<string, Design>();
const ids = new WeakMap<Design, number>();
let nextId = 1;
export const designId = (d: Design) => ids.get(d)!;

export function intern(d: Design): Design {
  if (ids.has(d)) return d;
  const key = JSON.stringify([d.tier, d.size, d.supply, d.wires.map((w) => [w.from, w.to, w.port]),
    d.cells.map((c) => c && [c.kind, c.rot, c.recipe ?? 0, c.res ?? 0, c.name ?? 0, c.design ? designId(intern(c.design)) : 0])]);
  const hit = pool.get(key);
  if (hit) return hit;
  const made: Design = { tier: d.tier, size: d.size, supply: d.supply, wires: d.wires, cells: d.cells.map((c) => (c?.design ? { ...c, design: intern(c.design) } : c)) };
  ids.set(made, nextId++);
  pool.set(key, made);
  return made;
}
export const emptyDesign = (tier: number): Design => {
  const size = zoneSize(tier);
  return intern({ tier, size, cells: Array(size * size).fill(null), wires: [], supply: [null, null, null] });
};
/** 빈 구역 하나 */
export const emptyZone = (tier: number): Device => ({ kind: 'zone', rot: 0, design: emptyDesign(tier) });
/** 안에 아무것도 없는 구역 (빈 칸과 같다) */
export const isEmptyZone = (d: Device | null | undefined) => !d || (d.kind === 'zone' && !d.design!.cells.some((c) => c));
export const emptyGrid = (size: number): Grid => ({ size, cells: Array(size * size).fill(null), wires: [] });

/** 설계마다 한 번만 계산하는 함수 */
export function memoDesign<T>(fn: (d: Design) => T): (d: Design) => T {
  const cache = new WeakMap<Design, { v: T }>();
  return (d) => {
    let hit = cache.get(d);
    if (!hit) cache.set(d, (hit = { v: fn(d) }));
    return hit.v;
  };
}

/** 구역 값 = 안의 장치 가격 합. 구역 자체 가격은 없다 (NUMBERS 5.2) */
export const designPrice = memoDesign((d): number => d.cells.reduce((s, c) => s + (c ? price(c) : 0), 0));
export function price(d: Device): number {
  return d.kind === 'zone' ? designPrice(d.design!) : PRICE[d.kind];
}
/** 안에 든 장치 수 (썸네일의 채움) */
export const deviceCount = memoDesign((d): number => d.cells.reduce((s, c) => s + (!c ? 0 : c.design ? deviceCount(c.design) : 1), 0));
/** N단 구역에 들어가는 칸 수 */
export function zoneCells(tier: number): number {
  let n = 1;
  for (let t = 1; t <= tier; t++) n *= zoneSize(t) ** 2;
  return n;
}
const containsIn = (kind: Kind) => {
  const f: (d: Design) => boolean = memoDesign((d) => d.cells.some((c) => c && (c.kind === kind || (c.design ? f(c.design) : false))));
  return f;
};
const storageIn = containsIn('storage');
const starIn = containsIn('star');
export const hasStorage = (d: Device) => d.kind === 'storage' || d.kind === 'manual_storage' || (!!d.design && storageIn(d.design));
export const hasStar = (d: Device) => d.kind === 'star' || (!!d.design && starIn(d.design));


// ── 연결 ──────────────────────────────────────────
export interface Link extends Wire { readonly auto: boolean }
export const portMid = (size: number) => Math.floor((size - 1) / 2);
/** 공급구 p 가 붙은 칸 */
export function supplyCell(size: number, p: number): number {
  const m = portMid(size);
  return p === 0 ? m : p === 1 ? (size - 1) * size + m : m * size;
}
export const resultCell = (size: number) => portMid(size) * size + size - 1;

export function neighbor(size: number, i: number, side: Side): number {
  const x = i % size, y = Math.floor(i / size);
  if (side === 0) return y > 0 ? i - size : -1;
  if (side === 1) return x < size - 1 ? i + 1 : -1;
  if (side === 2) return y < size - 1 ? i + size : -1;
  return x > 0 ? i - 1 : -1;
}

const linkCache = new WeakMap<Grid, Link[]>();
/** 옆 칸 자동 연결 + 손으로 이은 선 */
export function links(g: Grid): Link[] {
  const hit = linkCache.get(g);
  if (hit) return hit;
  const out: Link[] = [];
  g.cells.forEach((d, i) => {
    if (!d || !hasOutput(d)) return;
    const s = outSide(d);
    const n = neighbor(g.size, i, s);
    const t = n >= 0 ? g.cells[n] : null;
    if (t) {
      const p = inPorts(t).find((q) => portSide(t, q) === (s + 2) % 4);
      if (p !== undefined) out.push({ from: i, to: n, port: p, auto: true });
    }
    if (g.tier !== undefined && i === resultCell(g.size) && s === 1) out.push({ from: i, to: RESULT, port: 0, auto: true });
  });
  g.supply?.forEach((r, p) => {
    if (!r) return;
    const c = supplyCell(g.size, p), t = g.cells[c];
    if (!t) return;
    const q = inPorts(t).find((k) => portSide(t, k) === PORT_SIDE[p]);
    if (q !== undefined) out.push({ from: supplyId(p), to: c, port: q, auto: true });
  });
  // 손으로 이은 선이 같은 두 장치의 자동 연결을 대신한다
  const made = new Map<string, Link>(), pairs = new Set<string>();
  for (const w of g.wires) {
    const a = w.from >= 0 ? g.cells[w.from] : g.supply?.[supplyPort(w.from)];
    const b = w.to >= 0 ? g.cells[w.to] : w.to === RESULT && g.tier !== undefined;
    if (!a || !b || (w.to >= 0 && !inPorts(g.cells[w.to]!).includes(w.port))) continue;
    made.set(`${w.from},${w.to},${w.port}`, { ...w, auto: false });
    pairs.add(`${w.from},${w.to}`);
  }
  const all = [...out.filter((l) => !pairs.has(`${l.from},${l.to}`)), ...made.values()];
  linkCache.set(g, all);
  return all;
}
