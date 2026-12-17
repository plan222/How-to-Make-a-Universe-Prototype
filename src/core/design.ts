import { PRICE, isLimited, zoneSize, type Kind, type Res } from './data';
import { isPipeGrid, pipeAt, pipesOf } from './pipe';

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
  /** 칸 크기 천체 조립기의 한 변. 이 칸이 왼쪽 위이고 나머지 칸은 덮인다 (PRD 11.4) */
  readonly span?: number;
  /** 보관함 · 기초 보관함의 네 변 포트 (북 · 동 · 남 · 서): 입력 · 출력 · 없음 (PRD 5.7). 없으면 서 입력 · 동 출력 */
  readonly io?: readonly Io[];
  /** 출력 포트마다 내보낼 자원. 없으면 들어온 것 */
  readonly outs?: readonly (Res | null)[];
}
export type Io = 'in' | 'out' | null;
/** out 은 출력이 여럿인 장치(보관함)에서 선이 나가는 변.
 *  path 는 장치를 놓는 화면에서 관이 지나는 칸들 (출력 쪽부터). 없으면 길이 없어 흐르지 않는다. [] 이면 출력과 입력이 맞붙었다 (PRD 5.4) */
export interface Wire { readonly from: number; readonly to: number; readonly port: number; readonly out?: number; readonly path?: readonly number[] }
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
/** 네 변 포트를 고르는 장치. 입력 포트 번호가 곧 변이다 */
export const isStore = (d: Device | null | undefined) => d?.kind === 'storage' || d?.kind === 'manual_storage';
export const DEFAULT_IO: readonly Io[] = [null, 'out', null, 'in'];
export const ioOf = (d: Device): readonly Io[] => d.io ?? DEFAULT_IO;
export const portSide = (d: Device, port: number) => (isStore(d) ? port : (PORT_SIDE[port] + d.rot) % 4) as Side;
/** 출력 변들. 보관함은 여럿일 수 있다 */
export const outSides = (d: Device): Side[] => (isStore(d) ? ([0, 1, 2, 3] as Side[]).filter((k) => ioOf(d)[k] === 'out') : hasOutput(d) ? [((1 + d.rot) % 4) as Side] : []);
export const outSide = (d: Device, out?: number) => (isStore(d) ? ((out ?? outSides(d)[0] ?? 1) as Side) : ((1 + d.rot) % 4) as Side);
/** 보관함 출력 변이 내보내는 자원. 고르지 않았으면 null (들어온 것) */
export const outPick = (d: Device, out?: number): Res | null => (isStore(d) && out !== undefined ? d.outs?.[out] ?? null : null);

export function inPorts(d: Device): number[] {
  switch (d.kind) {
    case 'manual_assembler': case 'assembler': case 'celestial': return [0, 1, 2];
    case 'void_in': return [2];
    case 'storage': case 'manual_storage': return [0, 1, 2, 3].filter((k) => ioOf(d)[k] === 'in');
    case 'zone': return [0, 1, 2].filter((p) => d.design!.supply[p]);
    default: return [];
  }
}
export const hasOutput = (d: Device): boolean => (isStore(d) ? ioOf(d).includes('out') : d.kind !== 'void_in' && d.kind !== 'celestial');

// ── 같은 설계는 같은 객체로 ─────────────────────────
const pool = new Map<string, Design>();
const ids = new WeakMap<Design, number>();
let nextId = 1;
export const designId = (d: Design) => ids.get(d)!;

export function intern(d: Design): Design {
  if (ids.has(d)) return d;
  const key = JSON.stringify([d.tier, d.size, d.supply, d.wires.map((w) => [w.from, w.to, w.port]),
    d.wires.map((w) => w.out ?? -9), d.wires.map((w) => w.path ?? 0), d.cells.map((c) => c && [c.kind, c.rot, c.recipe ?? 0, c.res ?? 0, c.name ?? 0, c.span ?? 0, c.io ?? 0, c.outs ?? 0, c.design ? designId(intern(c.design)) : 0])]);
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
/** 안에 든, 장치 한도에 세는 장치 수 (생성기 · 조립기, PRD 4.1) */
export const limitedDevices = memoDesign((d): number => d.cells.reduce((s, c) => s + (!c ? 0 : c.design ? limitedDevices(c.design) : isLimited(c.kind) ? 1 : 0), 0));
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
const celIn = containsIn('celestial');
export const hasStorage = (d: Device) => d.kind === 'storage' || d.kind === 'manual_storage' || (!!d.design && storageIn(d.design));
/** 천체 조립기가 들어 있는가 (판에 하나뿐이다, PRD 11.3) */
export const hasCel = (d: Device | null | undefined) => !!d && (d.kind === 'celestial' || (!!d.design && celIn(d.design)));
/** 천체 조립기를 뺀 설계. 복사 · 서랍에 넣을 때 그 자리는 빈칸이 된다 */
export const stripCel: (d: Design) => Design = memoDesign((d) => {
  if (!celIn(d)) return d;
  const gone = new Set<number>();
  const cells = d.cells.map((c, i) => { if (c?.kind === 'celestial') { gone.add(i); return null; } return c?.design && celIn(c.design) ? { ...c, design: stripCel(c.design) } : c; });
  return intern({ ...d, cells, wires: d.wires.filter((w) => !gone.has(w.from) && !gone.has(w.to)) });
});
const coverCache = new WeakMap<Grid, Map<number, number>>();
/** 칸 크기 천체 조립기가 덮은 칸 → 그 조립기의 칸 (왼쪽 위) */
export function coverOf(g: Grid): Map<number, number> {
  let m = coverCache.get(g);
  if (!m) {
    m = new Map();
    g.cells.forEach((c, i) => {
      const k = c?.span ?? 1;
      if (k > 1) for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) if (x || y) m!.set(i + y * g.size + x, i);
    });
    coverCache.set(g, m);
  }
  return m;
}
/** 그 칸을 차지한 장치의 칸. 덮인 칸이면 조립기 칸 */
export const anchorOf = (g: Grid, i: number) => coverOf(g).get(i) ?? i;
/** 빈 칸인가 (덮인 칸 · 관이 지나는 칸은 빈 칸이 아니다) */
export const isFreeCell = (g: Grid, i: number) => !g.cells[i] && !coverOf(g).has(i) && !pipeAt(g, i);


// ── 연결 ──────────────────────────────────────────
/** 이어진 선. 옆 칸끼리 저절로 이어지는 규칙은 없다 — 모든 연결은 손으로 잇는다 (ROADMAP 결정 12) */
export type Link = Wire;
/** 판 한 변의 가운데 칸 번호(⌊(k − 1) / 2⌋). 확장할 때 옛 판이 놓이는 자리 (PRD 6.3) */
export const midIndex = (size: number) => Math.floor((size - 1) / 2);
/** 판 테두리 포트의 자리: 늘 변의 정가운데다. 짝수 칸이면 두 칸 사이 (PRD 6.2).
 *  공급구 0 · 1 · 2 = 위 · 아래 · 왼쪽, 결과구 = 오른쪽 */
export function portPoint(size: number, id: number): { x: number; y: number } {
  const m = size / 2;
  if (id === RESULT) return { x: size, y: m };
  const p = supplyPort(id);
  return p === 0 ? { x: m, y: 0 } : p === 1 ? { x: m, y: size } : { x: 0, y: m };
}

const linkCache = new WeakMap<Grid, Link[]>();
/** 손으로 이은 선 가운데 지금 유효한 것 */
export function links(g: Grid): Link[] {
  const hit = linkCache.get(g);
  if (hit) return hit;
  const made = new Map<string, Link>();
  for (const w of g.wires) {
    const a = w.from >= 0 ? g.cells[w.from] : g.supply?.[supplyPort(w.from)];
    const b = w.to >= 0 ? g.cells[w.to] : w.to === RESULT && g.tier !== undefined;
    if (!a || !b || (w.to >= 0 && !inPorts(g.cells[w.to]!).includes(w.port))) continue;
    // 보관함은 고른 출력 변에서만 나간다
    if (typeof a === 'object' && isStore(a) && (w.out === undefined || ioOf(a)[w.out] !== 'out')) continue;
    // 장치를 놓는 화면에서는 관이 제대로 이어진 선만 흐른다
    if (isPipeGrid(g) && !pipesOf(g).ok.has(w)) continue;
    made.set(`${w.from},${w.to},${w.port},${w.out ?? ''}`, w);
  }
  const all = [...made.values()];
  linkCache.set(g, all);
  return all;
}
