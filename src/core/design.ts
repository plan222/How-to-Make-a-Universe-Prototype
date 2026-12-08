import { PRICE, WARP_PRICE, isManual, type Kind, type Res } from './data';

/** 변: 0 북 · 1 동 · 2 남 · 3 서 */
export type Side = 0 | 1 | 2 | 3;

/** 장치 하나의 설계. 바꾸지 않고 새로 만들어 쓴다 */
export interface Device {
  readonly kind: Kind;
  readonly rot: number;
  readonly recipe?: Res;
  /** 공허주머니 출구가 꺼낼 자원 */
  readonly res?: Res;
  readonly design?: Design;
  readonly bp?: number;
}
export interface Wire { readonly from: number; readonly to: number; readonly port: number }
export interface Grid {
  readonly size: number;
  readonly cells: readonly (Device | null)[];
  readonly wires: readonly Wire[];
  readonly tier?: number;
  readonly supply?: readonly (Res | null)[];
}
/** 공간 왜곡 장치 안의 배치. intern 을 거쳐 내용이 같으면 같은 객체다 */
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
    case 'warp': return [0, 1, 2].filter((p) => d.design!.supply[p]);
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
    d.cells.map((c) => c && [c.kind, c.rot, c.recipe ?? 0, c.res ?? 0, c.bp ?? 0, c.design ? designId(intern(c.design)) : 0])]);
  const hit = pool.get(key);
  if (hit) return hit;
  const made: Design = { tier: d.tier, size: d.size, supply: d.supply, wires: d.wires, cells: d.cells.map((c) => (c?.design ? { ...c, design: intern(c.design) } : c)) };
  ids.set(made, nextId++);
  pool.set(key, made);
  return made;
}
export const emptyDesign = (tier: number, size: number): Design =>
  intern({ tier, size, cells: Array(size * size).fill(null), wires: [], supply: [null, null, null] });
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

export const designPrice = memoDesign((d): number => d.tier * WARP_PRICE + d.cells.reduce((s, c) => s + (c ? price(c) : 0), 0));
export function price(d: Device): number {
  return d.kind === 'warp' ? designPrice(d.design!) : PRICE[d.kind];
}
const containsIn = (kind: Kind) => {
  const f: (d: Design) => boolean = memoDesign((d) => d.cells.some((c) => c && (c.kind === kind || (c.design ? f(c.design) : false))));
  return f;
};
const storageIn = containsIn('storage');
const starIn = containsIn('star');
export const hasStorage = (d: Device) => d.kind === 'storage' || d.kind === 'manual_storage' || (!!d.design && storageIn(d.design));
export const hasStar = (d: Device) => d.kind === 'star' || (!!d.design && starIn(d.design));

/** 이 격자에 넣을 수 있는 장치인가 (PRD 6.0). 단계가 엄격히 줄어드니 순환도 생기지 않는다 */
export function fits(grid: Grid, d: Device): boolean {
  if (grid.tier === undefined) return true;
  return !isManual(d.kind) && (d.kind !== 'warp' || d.design!.tier < grid.tier);
}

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

// ── 내부 확장 (ROADMAP A9) ──────────────────────────
export function expandDesign(root: Design, size: number): Design {
  let d = root;
  while (d.size < size) d = expandOnce(d);
  return d;
}
const expandOnce = memoDesign((d): Design => {
  const n = d.size, m = n + 1, off = n % 2 === 0 ? 1 : 0;
  const move = (i: number) => (i < 0 ? i : (Math.floor(i / n) + off) * m + (i % n) + off);
  const cells: (Device | null)[] = Array(m * m).fill(null);
  d.cells.forEach((c, i) => { if (c) cells[move(i)] = c.design ? { ...c, design: expandOnce(c.design) } : c; });
  const wires = d.wires.map((w) => ({ ...w, from: move(w.from), to: move(w.to) }));
  // 테두리와 맞닿아 이어졌던 것은 선으로 남긴다. 여전히 맞닿아 있으면 links 가 하나만 쓴다
  const next: Design = { tier: d.tier, size: m, supply: d.supply, cells, wires };
  const had = new Set(links(next).map((l) => `${l.from},${l.to}`));
  const extra = links(d).filter((l) => l.auto).map((l) => ({ from: move(l.from), to: move(l.to), port: l.port })).filter((w) => !had.has(`${w.from},${w.to}`));
  return intern({ ...next, wires: [...wires, ...extra] });
});
