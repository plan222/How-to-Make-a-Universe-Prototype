import { PRICE, isLimited, zoneDim, type Kind, type Res } from './data';
import { COL_STEP, HEX_R, cellCount, boardH, boardW, center, cornerDir, dim, dimCount, dimFlat, dimH, dimHex, dimW, flatDim, hexDim, flower, flowerR, hexRoute, pathLength, portCorner, type Dim, type XY } from './hex';

/** 포트가 놓이는 육각의 꼭짓점: 0 오른쪽 · 1 오른아래 · 2 왼아래 · 3 왼쪽 · 4 왼위 · 5 오른위 */
export type Side = 0 | 1 | 2 | 3 | 4 | 5;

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
  /** 칸 크기 천체 조립기의 크기: 2 → 7칸, 3 · 4 → 19칸 꽃모양. 이 칸이 가운데이고 둘레 칸은 덮인다 (PRD 11.4) */
  readonly span?: number;
  /** 보관함 · 기초 보관함의 여섯 변 포트: 입력 · 출력 · 없음 (PRD 5.7). 없으면 다른 장치와 같다 (왼쪽 반 입력 · 오른쪽 반 출력) */
  readonly io?: readonly Io[];
  /** 출력 포트마다 내보낼 자원. 없으면 들어온 것 */
  readonly outs?: readonly (Res | null)[];
}
export type Io = 'in' | 'out' | null;
/** port: 받는 쪽 입력 포트 (0 · 1 · 2, 보관함은 변). out: 선이 나가는 출력 포트 (0 · 1 · 2, 보관함은 변). 없으면 0 */
export interface Wire { readonly from: number; readonly to: number; readonly port: number; readonly out?: number }
export interface Grid {
  /** 가로 칸 수 */
  readonly size: number;
  /** 세로 칸 수. 없으면 size (정사각) */
  readonly h?: number;
  /** 육각 판의 반지름. 없으면 직사각 판 */
  readonly hex?: number;
  /** 위아래가 평평한 육각 판의 크기 k (B125) */
  readonly flat?: number;
  readonly cells: readonly (Device | null)[];
  readonly wires: readonly Wire[];
  readonly tier?: number;
  readonly supply?: readonly (Res | null)[];
}
/** 구역 안의 배치. tier 는 N단 구역의 N. intern 을 거쳐 내용이 같으면 같은 객체다 */
export interface Design extends Grid { readonly tier: number; readonly supply: readonly (Res | null)[] }

/** 결과구 0 (구역 안에서 Wire.to 로 쓴다). 결과구는 셋: resultId(0 · 1 · 2) */
export const RESULT = -1;
export const resultId = (p: number) => (p === 0 ? RESULT : -4 - p);
export const isResult = (id: number) => id === RESULT || id === -5 || id === -6;
export const resultPort = (id: number) => (id === RESULT ? 0 : -id - 4);
/** 공급구 p 를 Wire.from 으로 쓸 때의 값. p 는 장치의 입력 포트 번호와 같다 */
export const supplyId = (p: number) => -1 - p - 1;
export const supplyPort = (from: number) => -from - 2;

/** 포트는 꼭짓점에 있다. 입력 포트 0 · 1 · 2 = 왼쪽 · 왼아래 · 왼위, 출력 포트 0 · 1 · 2 = 오른쪽 · 오른위 · 오른아래 (회전 전). 왼쪽 반이 입력, 오른쪽 반이 출력 */
export const IN_SIDES = [3, 2, 4] as const;
export const OUT_SIDES = [0, 5, 1] as const;
/** 여섯 변 포트를 고르는 장치. 포트 번호가 곧 변이다 */
export const isStore = (d: Device | null | undefined) => d?.kind === 'storage' || d?.kind === 'manual_storage';
export const DEFAULT_IO: readonly Io[] = ['out', 'out', 'in', 'in', 'in', 'out'];
export const ioOf = (d: Device): readonly Io[] => d.io ?? DEFAULT_IO;
export const portSide = (d: Device, port: number) => (isStore(d) ? port : (IN_SIDES[port] + d.rot) % 6) as Side;
/** 출력 변들 */
export const outSides = (d: Device): Side[] => (isStore(d) ? ([0, 1, 2, 3, 4, 5] as Side[]).filter((k) => ioOf(d)[k] === 'out') : hasOutput(d) ? OUT_SIDES.map((k) => ((k + d.rot) % 6) as Side) : []);
/** 출력 포트 번호들 (보관함은 변) */
export const outPorts = (d: Device): number[] => (isStore(d) ? outSides(d) : hasOutput(d) ? [0, 1, 2] : []);
export const outSide = (d: Device, out?: number) => (isStore(d) ? ((out ?? outSides(d)[0] ?? 1) as Side) : ((OUT_SIDES[out ?? 0] + d.rot) % 6) as Side);
/** 보관함 출력 변이 내보내는 자원. 고르지 않았으면 null (들어온 것) */
export const outPick = (d: Device, out?: number): Res | null => (isStore(d) && out !== undefined ? d.outs?.[out] ?? null : null);

export function inPorts(d: Device): number[] {
  switch (d.kind) {
    case 'manual_assembler': case 'assembler': case 'celestial': return [0, 1, 2];
    case 'void_in': return [0, 1, 2];
    case 'storage': case 'manual_storage': return [0, 1, 2, 3, 4, 5].filter((k) => ioOf(d)[k] === 'in');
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
  const key = JSON.stringify([d.tier, d.size, d.h, d.hex ?? -1, d.flat ?? -1, d.supply, d.wires.map((w) => [w.from, w.to, w.port]),
    d.wires.map((w) => w.out ?? -9), d.cells.map((c) => c && [c.kind, c.rot, c.recipe ?? 0, c.res ?? 0, c.name ?? 0, c.span ?? 0, c.io ?? 0, c.outs ?? 0, c.design ? designId(intern(c.design)) : 0])]);
  const hit = pool.get(key);
  if (hit) return hit;
  const made: Design = { tier: d.tier, size: d.size, ...(d.h !== undefined && d.h !== d.size ? { h: d.h } : {}), ...(d.hex !== undefined ? { hex: d.hex } : {}), ...(d.flat !== undefined ? { flat: d.flat } : {}), supply: d.supply, wires: d.wires, cells: d.cells.map((c) => (c?.design ? { ...c, design: intern(c.design) } : c)) };
  ids.set(made, nextId++);
  pool.set(key, made);
  return made;
}
export const emptyDesign = (tier: number): Design => {
  return intern({ tier, ...emptyGrid(zoneDim(tier)), supply: [null, null, null] });
};
/** 빈 구역 하나 */
export const emptyZone = (tier: number): Device => ({ kind: 'zone', rot: 0, design: emptyDesign(tier) });
/** 안에 아무것도 없는 구역 (빈 칸과 같다) */
export const isEmptyZone = (d: Device | null | undefined) => !d || (d.kind === 'zone' && !d.design!.cells.some((c) => c));
export const emptyGrid = (n: Dim): Grid => ({ ...dimFields(n), cells: Array(dimCount(n)).fill(null), wires: [] });
/** 판 크기 (hex 함수에 넘긴다) */
export const dimOf = (g: { readonly size: number; readonly h?: number; readonly hex?: number; readonly flat?: number }): Dim =>
  (g.flat !== undefined ? flatDim(g.flat) : g.hex !== undefined ? hexDim(g.hex + 1) : dim(g.size, g.h ?? g.size));
/** Grid 에 적는 크기: size(가로)와, 정사각이 아니면 h */
export const dimFields = (n: Dim): { size: number; h?: number; hex?: number; flat?: number } =>
  dimFlat(n) !== undefined ? { size: dimW(n), h: dimH(n), flat: dimFlat(n) } : dimHex(n) !== undefined ? { size: dimW(n), hex: dimHex(n) } : dimW(n) === dimH(n) ? { size: dimW(n) } : { size: dimW(n), h: dimH(n) };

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
  for (let t = 1; t <= tier; t++) n *= cellCount(zoneDim(t));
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
      // 꽃모양: 가운데 칸이 장치 칸이고 둘레 칸이 덮인다
      const R = flowerR(c?.span);
      if (R) for (const k of flower(dimOf(g), i, R) ?? []) if (k !== i) m!.set(k, i);
    });
    coverCache.set(g, m);
  }
  return m;
}
/** 그 칸을 차지한 장치의 칸. 덮인 칸이면 조립기 칸 */
export const anchorOf = (g: Grid, i: number) => coverOf(g).get(i) ?? i;
/** 빈 칸인가 (덮인 칸은 빈 칸이 아니다) */
export const isFreeCell = (g: Grid, i: number) => !g.cells[i] && !coverOf(g).has(i);


// ── 연결 ──────────────────────────────────────────
/** 이어진 선. 옆 칸끼리 저절로 이어지는 규칙은 없다 — 모든 연결은 손으로 잇는다 (ROADMAP 결정 12) */
export type Link = Wire;
/** 판 한 변의 가운데 칸 번호(⌊(k − 1) / 2⌋). 확장할 때 옛 판이 놓이는 자리 (PRD 6.3) */
export const midIndex = (size: number) => Math.floor((size - 1) / 2);
/** 판 가운데 칸 */
export const midCell = (n: Dim) => midIndex(dimH(n)) * dimW(n) + midIndex(dimW(n));
/** 판 테두리 포트의 자리 (육각 좌표). 구역의 포트(꼭짓점)와 같은 쪽에 둔다 (PRD 6.2):
 *  공급구 0 · 1 · 2 = 왼쪽 · 왼아래 · 왼위, 결과구 0 · 1 · 2 = 오른쪽 · 오른위 · 오른아래 */
export function portPoint(size: Dim, id: number): { x: number; y: number } {
  const W = boardW(size), H = boardH(size), R = dimHex(size);
  // 육각 판: 판의 여섯 변이 꼭짓점 0 ~ 5 방향을 바라본다. 그 변의 가운데
  if (R !== undefined) { const d = cornerDir(portSideOf(id)), k = R * COL_STEP + HEX_R; return { x: W / 2 + d.x * k, y: H / 2 + d.y * k }; }
  // 위아래가 평평한 육각 판: 판의 꼭짓점이 0 ~ 5 방향이다. 칸의 포트처럼 그 꼭짓점 바깥
  const F = dimFlat(size);
  if (F !== undefined) { const d = cornerDir(portSideOf(id)), k = 2 * F * COL_STEP + HEX_R; return { x: W / 2 + d.x * k, y: H / 2 + d.y * k }; }
  // 꼭짓점 0 ~ 5 쪽의 테두리 자리
  const at = [{ x: W, y: H / 2 }, { x: W, y: H * 0.82 }, { x: 0, y: H * 0.82 }, { x: 0, y: H / 2 }, { x: 0, y: H * 0.18 }, { x: W, y: H * 0.18 }];
  return at[portSideOf(id)];
}
/** 장치 포트(꼭짓점 side)의 자리 (큰 장치는 꽃모양 바깥 꼭짓점). 판 테두리 포트(음수)는 그 자리 */
export function sidePt(grid: Grid, i: number, side: number): XY {
  if (i < 0) return portPoint(dimOf(grid), i);
  return portCorner(dimOf(grid), i, flowerR(grid.cells[i]?.span), side);
}
/** 선의 두 끝: 출력 포트 → 입력 포트 */
export function wireEnds(g: Grid, w: Wire): [XY, XY] {
  const a = w.from >= 0 ? sidePt(g, w.from, outSide(g.cells[w.from]!, w.out)) : portPoint(dimOf(g), w.from);
  const b = w.to >= 0 ? sidePt(g, w.to, portSide(g.cells[w.to]!, w.port)) : portPoint(dimOf(g), w.to);
  return [a, b];
}
const routeCache = new WeakMap<Grid, Map<string, XY[]>>();
/** 선이 지나는 길: 장치 사이 틈(육각의 변)을 따라 가장 짧게 (PRD 5.4) */
export function wireRoute(g: Grid, w: Wire): XY[] {
  let m = routeCache.get(g);
  if (!m) routeCache.set(g, (m = new Map()));
  const k = `${w.from},${w.to},${w.port},${w.out ?? 0}`;
  let r = m.get(k);
  if (!r) {
    const [a, b] = wireEnds(g, w), cover = coverOf(g);
    // 큰 장치 안쪽으로는 다니지 않는다
    const big = [...new Set(cover.values())].map((c) => ({ at: center(dimOf(g), c), r: flowerR(g.cells[c]?.span) + 0.2 }));
    r = hexRoute(dimOf(g), a, b, big.length ? (p) => big.some((k) => Math.hypot(p.x - k.at.x, p.y - k.at.y) < k.r) : undefined);
    m.set(k, r);
  }
  return r;
}
export const wireLength = (g: Grid, w: Wire) => pathLength(wireRoute(g, w));
/** 판 테두리 포트가 바라보는 꼭짓점 방향 (바깥쪽) */
export function portSideOf(id: number) { return isResult(id) ? [0, 5, 1][resultPort(id)] : [3, 2, 4][supplyPort(id)]; }

const linkCache = new WeakMap<Grid, Link[]>();
/** 손으로 이은 선 가운데 지금 유효한 것 */
export function links(g: Grid): Link[] {
  const hit = linkCache.get(g);
  if (hit) return hit;
  const made = new Map<string, Link>();
  for (const w of g.wires) {
    const a = w.from >= 0 ? g.cells[w.from] : g.supply?.[supplyPort(w.from)];
    const b = w.to >= 0 ? g.cells[w.to] : isResult(w.to) && g.tier !== undefined;
    if (!a || !b || (w.to >= 0 && !inPorts(g.cells[w.to]!).includes(w.port))) continue;
    // 보관함은 고른 출력 변에서만 나간다
    if (typeof a === 'object' && isStore(a) && (w.out === undefined || ioOf(a)[w.out] !== 'out')) continue;
    made.set(`${w.from},${w.to},${w.port},${w.out ?? ''}`, w);
  }
  const all = [...made.values()];
  linkCache.set(g, all);
  return all;
}
