// 게임 상태 → 그릴 것. 상태를 바꾸지 않는다.
import { analyze, type Analysis, type GridResult, type LinkStatus } from '../core/analysis';
import { BASIC_STORAGE_CAP, isManual, type Res } from '../core/data';
import { isPipeGrid, pipesOf, sameFlow, sameWire, srcEnd, dstEnd, type WireKey as PipeKey } from '../core/pipe';
import { RESULT, coverOf, deviceCount, isEmptyZone, limitedDevices, links, outSide, portPoint, portSide, supplyPort, zoneCells, type Design, type Grid } from '../core/design';
import { envOf, makeTime, storeTotal, type Game, type Loose } from '../core/game';
import { RES_COLOR, deviceLook, resIcon, rgb } from '../render/colors';
import { portsOf } from '../render/icons';
import type { Seg, Tile } from '../render/renderer';

const DIR = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export interface Pt { x: number; y: number }

/** 조립기 칸에 낱개로 보이는 수. 나머지는 숫자로 쓴다 */
export const SHOWN = 5;
/** 쌓인 낱개의 자리. 칸 왼쪽 위가 (0,0). n 은 쌓인 수 — 많을수록 작아진다 */
export function queuePos(kind: string, i: number, n: number): { x: number; y: number; s: number } {
  if (kind === 'manual_assembler') return { x: 0.23 + 0.108 * (i + 0.5), y: 0.7, s: 0.15 };
  const cols = n <= 6 ? 3 : n <= 12 ? 4 : n <= 20 ? 5 : 6, rows = Math.ceil(n / cols), w = 0.54 / cols;
  return { x: 0.23 + w * ((i % cols) + 0.5), y: 0.5 + (Math.floor(i / cols) - (Math.max(rows, 2) - 1) / 2) * w, s: w * 1.15 };
}
export const slotPos = (i: number) => ({ x: 0.32 + i * 0.18, y: 0.3, s: 0.17 });
/** 조립 칸을 기다리는 재료. 종류마다 하나만 그리고 수를 쓴다 */
export const stockPos = (i: number) => ({ x: 0.29 + i * 0.2, y: 0.5, s: 0.12 });
export const stockKinds = (stock: Res[]) => [...new Set(stock)].slice(0, 3).map((r) => [r, stock.filter((x) => x === r).length] as const);

/** 구역 썸네일의 채움: 생성기 · 조립기 수 ÷ 장치 한도(안의 1단 구역 수만큼) (UI U5.6). 0 빈 구역 · 1 조금 · 2 절반 · 3 가득 */
export function fillLevel(d: Design, limit: number): number {
  if (!deviceCount(d)) return 0;
  const k = limitedDevices(d) / (limit * (zoneCells(d.tier) / zoneCells(1)));
  return k < 0.3 ? 1 : k < 0.8 ? 2 : 3;
}
const BLOCKED = ['noOutput', 'noRecipe', 'noRes', 'blocked', 'voidFull'];
const innerCache = new WeakMap<Analysis, boolean>();
/** 안쪽 어딘가에 막힌 장치가 있는가 */
function innerBlocked(d: Design, g: Game): boolean {
  const a = analyze(d, envOf(g));
  let hit = innerCache.get(a);
  if (hit === undefined) {
    hit = d.cells.some((c, i) => c && (c.kind === 'zone' ? !isEmptyZone(c) && innerBlocked(c.design!, g) : !isManual(c.kind) && BLOCKED.includes(a.grid.cells[i]?.reason ?? 'ok')));
    innerCache.set(a, hit);
  }
  return hit;
}

/** 조립기 홈 · 쌓인 낱개의 막힘까지 본 상태 */
export function isBlocked(g: Game, r: GridResult, grid: Grid, i: number, main: boolean): boolean {
  const d = grid.cells[i]!, s = r.cells[i];
  if (d.kind === 'manual_storage') return main && storeTotal(g.rt[i]!) > BASIC_STORAGE_CAP - 1;
  if (isManual(d.kind)) return main && g.rt[i]!.queue.length >= g.stats.output_queue;
  return !!s && ['noOutput', 'noRecipe', 'noRes', 'blocked', 'voidFull', 'empty'].includes(s.reason) || (s?.reason === 'short' && s.act < 1e-6);
}

export function buildTiles(g: Game, grid: Grid, r: GridResult, main: boolean, margin: number, sel: Set<number>): Tile[] {
  const tiles: Tile[] = [];
  grid.cells.forEach((d, i) => {
    if (!d || isEmptyZone(d)) return;
    const s = r.cells[i], rt = main ? g.rt[i] : null;
    if (d.kind === 'zone') {
      const out = analyze(d.design!, envOf(g)).outRes, look = deviceLook(d, out);
      tiles.push({
        x: (i % grid.size) + 0.5 + margin, y: Math.floor(i / grid.size) + 0.5 + margin, scale: 1, icon: look.icon, color: rgb(look.color), kind: 3, fill: fillLevel(d.design!, g.stats.device_limit),
        act: Math.min(1, Math.max(0.5, (s?.act ?? 0) ** 0.5)), selected: sel.has(i) ? 1 : 0, phase: (i * 1.7) % 6.28, ports: portsOf(d),
        blocked: innerBlocked(d.design!, g) || (s && BLOCKED.includes(s.reason)) ? 1 : 0,
      });
      return;
    }
    const look = deviceLook(d, s?.out?.res ?? null);
    const manual = isManual(d.kind);
    const making = rt && rt.making >= 0;
    // 칸 크기 천체 조립기는 차지한 칸 전체에 걸쳐 크게 그린다
    const k = d.span ?? 1;
    tiles.push({
      x: (i % grid.size) + k / 2 + margin, y: Math.floor(i / grid.size) + k / 2 + margin, scale: k, icon: look.icon, color: rgb(look.color),
      act: manual ? (making ? 1 : 0.25) : Math.min(1, Math.max(s?.reason === 'ok' ? 0.5 : 0, (s?.act ?? 0) ** 0.5)),
      selected: sel.has(i) ? 1 : 0, kind: manual ? 1 : 0, phase: (i * 1.7) % 6.28, ports: portsOf(d),
      progress: making ? Math.min(1, rt.making / makeTime(g, d.kind)) : 0,
      surge: rt && rt.surge > 0 && g.stats.auto_click > 0 ? Math.min(1, rt.surge / g.stats.auto_click) : 0,
      blocked: isBlocked(g, r, grid, i, main) && !sel.has(i) ? 1 : 0, dim: s?.reason === 'short' ? 1 : 0,
    });
  });
  return tiles;
}
export const item = (res: Res, x: number, y: number, scale: number, phase = 0): Tile =>
  ({ x, y, scale, icon: resIcon(res), color: rgb(RES_COLOR[res]), act: 1, kind: 2, phase });

/** 쌓인 낱개 · 홈 · 선을 타는 낱개 */
export function buildItems(g: Game, margin: number, hide: { cell: number; index: number } | null): { tile: Tile; res: Res }[] {
  const out: { tile: Tile; res: Res }[] = [], n = g.main.size;
  g.main.cells.forEach((d, i) => {
    if (!d || !isManual(d.kind)) return;
    const rt = g.rt[i]!, ox = (i % n) + margin, oy = Math.floor(i / n) + margin;
    rt.queue.forEach((res, k) => {
      if (d.kind === 'manual_assembler' && k >= SHOWN) return;
      if (hide && hide.cell === i && hide.index === k) return;
      const p = queuePos(d.kind, k, rt.queue.length);
      out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) });
    });
    if (d.kind === 'manual_assembler') stockKinds(rt.stock).forEach(([res], k) => { const p = stockPos(k); out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) }); });
    if (d.kind === 'manual_assembler') rt.slots.forEach((res, k) => { const p = slotPos(k); out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) }); });
  });
  g.loose.forEach((l: Loose, i) => { if (!l.held) out.push({ res: l.res, tile: item(l.res, l.x + margin, l.y + margin, 0.42 * (1 - (1 - Math.min(1, l.age / 0.5)) ** 3), i) }); });
  for (const f of g.flights) {
    const l = g.last.links.find((x) => x.from === f.from && x.to === f.to && x.port === f.port && (x.out ?? -1) === (f.out ?? -1));
    const path = l?.path && isPipeGrid(g.main) ? pipePoints(g.main, l, l.path) : l ? route(g.main, l) : [center(g.main, f.from), center(g.main, f.to)];
    const p = along(path, Math.min(1, f.t));
    out.push({ res: f.res, tile: item(f.res, p.x + margin, p.y + margin, 0.24) });
  }
  return out;
}

/** 장치 가운데에서 side 쪽으로 r. k 칸짜리 장치는 테두리가 그만큼 바깥이다 */
export const sidePoint = (i: number, side: number, size: number, r: number, k = 1): Pt => ({ x: (i % size) + k / 2 + DIR[side][0] * (r + (k - 1) / 2), y: Math.floor(i / size) + k / 2 + DIR[side][1] * (r + (k - 1) / 2) });
const center = (g: Grid, i: number): Pt => { const k = g.cells[i]?.span ?? 1; return { x: (i % g.size) + k / 2, y: Math.floor(i / g.size) + k / 2 }; };
const at = (g: Grid, i: number, side: number, r: number) => sidePoint(i, side, g.size, r, g.cells[i]?.span ?? 1);
/** 테두리 포트 자리 (변의 정가운데)에서 바깥으로 off 만큼. 공급 0 · 1 · 2 = 위 · 아래 · 왼쪽, 결과 = 오른쪽 */
export function borderPort(size: number, id: number, off = 0): Pt {
  const q = portPoint(size, id);
  if (id === RESULT) return { x: q.x + off, y: q.y };
  const p = supplyPort(id);
  return p === 0 ? { x: q.x, y: -off } : p === 1 ? { x: q.x, y: size + off } : { x: -off, y: q.y };
}

/** 선이 나가는 자리. out 은 보관함의 출력 변 */
export const outPoint = (g: Grid, from: number, out?: number): Pt => (from >= 0 ? at(g, from, outSide(g.cells[from]!, out), 0.45) : borderPort(g.size, from, 0.12));

const routes = new WeakMap<Grid, Map<string, Pt[]>>();
type WireKey = PipeKey;
const keyOf = (l: WireKey) => `${l.from},${l.to},${l.port},${l.out ?? ''}`;
/** 칸 사이 골목만 지나는 직각 경로. 판이 바뀌면 판의 선을 한꺼번에 다시 그어 같은 골목을 쓰는 선끼리 비켜 세운다 */
export function route(g: Grid, l: WireKey): Pt[] {
  let seen = routes.get(g);
  if (!seen) routes.set(g, (seen = layWires(g)));
  let path = seen.get(keyOf(l));
  if (!path) seen.set(keyOf(l), (path = findRoute(g, l)));
  return path;
}
/** 골목 한 줄에 나란히 설 때의 간격. 골목 폭이 칸의 약 0.21 이라 세 줄까지 들어간다 */
const LANE = 0.045, LANES = [0, 1, -1, 2, -2];
function layWires(g: Grid): Map<string, Pt[]> {
  const out = new Map<string, Pt[]>();
  // 같은 입력으로 모이는 선은 한 줄로 합쳐도 된다. 다른 선과는 겹치지 않게 비킨다
  const used = new Map<string, { a: number; b: number; group: string; lane: number }[]>();
  const same = (p: number, q: number) => Math.abs(p - q) < 1e-6;
  for (const l of links(g)) {
    const path = findRoute(g, l);
    out.set(keyOf(l), path);
    const group = `${l.to},${l.port}`;
    // 처음과 끝 토막은 포트와 골목을 잇는 짧은 토막이다. 그 사이만 골목을 따라간다
    for (let i = 1; i < path.length - 2; i++) {
      const p = path[i], q = path[i + 1], flat = same(p.y, q.y), k = flat ? 'y' : 'x', along = flat ? 'x' : 'y';
      const line = `${k}${Math.round(p[k] * 2)}`, a = Math.min(p[along], q[along]), b = Math.max(p[along], q[along]);
      const list = used.get(line) ?? [];
      const hit = list.filter((u) => u.a < b - 1e-6 && a < u.b - 1e-6);
      const mine = hit.find((u) => u.group === group);
      const taken = new Set(hit.filter((u) => u.group !== group).map((u) => u.lane));
      const lane = mine && !taken.has(mine.lane) ? mine.lane : LANES.findIndex((_, n) => !taken.has(n));
      list.push({ a, b, group, lane: Math.max(0, lane) }); used.set(line, list);
      const off = LANES[Math.max(0, lane)] * LANE;
      p[k] += off; q[k] += off;
    }
  }
  return out;
}
const STEP = 10, BEND = 12;
function findRoute(g: Grid, l: WireKey): Pt[] {
  const leave = l.from >= 0 ? outSide(g.cells[l.from]!, l.out) : [2, 0, 1][supplyPort(l.from)];
  const side = l.to >= 0 ? portSide(g.cells[l.to]!, l.port) : 3, enter = (side + 2) % 4;
  const a = l.from >= 0 ? at(g, l.from, leave, 0.5) : borderPort(g.size, l.from);
  const b = l.to >= 0 ? at(g, l.to, side, 0.5) : borderPort(g.size, RESULT);
  // 반 칸 간격의 점 위에서 가장 싼 길을 찾는다. 짝수 줄이 칸 사이 골목이고, 홀수 줄(칸 가운데)로는 다니지 않는다
  const n = g.size * 2 + 1, id = (p: Pt) => Math.round(p.y * 2) * n + Math.round(p.x * 2), goal = id(b);
  // 큰 장치(칸 크기 천체 조립기) 밑의 골목으로는 다니지 않는다
  const inside = new Uint8Array(n * n);
  if (coverOf(g).size) g.cells.forEach((c, i) => {
    const k = c?.span ?? 1;
    if (k < 2) return;
    const x0 = (i % g.size) * 2, y0 = Math.floor(i / g.size) * 2;
    for (let y = y0 + 1; y < y0 + k * 2; y++) for (let x = x0 + 1; x < x0 + k * 2; x++) inside[y * n + x] = 1;
  });
  const cost = new Float64Array(n * n * 4).fill(Infinity), prev = new Int32Array(n * n * 4).fill(-1);
  const buckets: number[][] = [];
  const reach = (s: number, c: number, from: number) => { if (c < cost[s]) { cost[s] = c; prev[s] = from; (buckets[c] ??= []).push(s); } };
  reach(id(a) * 4 + leave, 0, -1);
  let end = -1;
  for (let c = 0; c < buckets.length && end < 0; c++) for (const s of buckets[c] ?? []) {
    if (cost[s] !== c) continue;
    const p = s >> 2, dir = s & 3, x = p % n, y = (p - x) / n;
    if (p === goal && dir === enter) { end = s; break; }
    for (const turn of [1, 3]) reach(p * 4 + ((dir + turn) % 4), c + BEND, s);
    const nx = x + DIR[dir][0], ny = y + DIR[dir][1];
    if (nx < 0 || ny < 0 || nx >= n || ny >= n || (dir % 2 ? y : x) % 2 === 1 || inside[ny * n + nx]) continue;
    reach((ny * n + nx) * 4 + dir, c + STEP, s);
  }
  const mid: Pt[] = [];
  for (let s = end; s >= 0; s = prev[s]) { const p = s >> 2; mid.unshift({ x: (p % n) / 2, y: Math.floor(p / n) / 2 }); }
  const same = (p: number, q: number) => Math.abs(p - q) < 1e-6;
  // 꺾을 때 같은 점이 거듭 나온다. 겹친 점을 빼고 꺾이는 점만 남긴다
  const all = [outPoint(g, l.from, l.out), ...mid, l.to >= 0 ? at(g, l.to, side, 0.4) : borderPort(g.size, RESULT, 0.12)]
    .filter((p, i, list) => !i || !same(p.x, list[i - 1].x) || !same(p.y, list[i - 1].y));
  return all.filter((p, i) => {
    const q = all[i - 1], r = all[i + 1];
    return !q || !r || !((same(q.x, p.x) && same(p.x, r.x)) || (same(q.y, p.y) && same(p.y, r.y)));
  }).map((p) => ({ ...p }));
}
export function along(path: Pt[], t: number): Pt {
  const len = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.y - path[i].y));
  let left = t * len.reduce((s, x) => s + x, 0);
  for (let i = 0; i < len.length; i++) {
    if (left <= len[i] || i === len.length - 1) { const k = len[i] ? Math.min(1, left / len[i]) : 0; return { x: path[i].x + (path[i + 1].x - path[i].x) * k, y: path[i].y + (path[i + 1].y - path[i].y) * k }; }
    left -= len[i];
  }
  return path[0];
}
export function segments(path: Pt[], color: string, margin: number, o: { width?: number; flow?: number; alpha?: number; dashed?: number } = {}): Seg[] {
  let start = 0;
  return path.slice(1).map((p, i) => {
    const q = path[i], s: Seg = { ax: q.x + margin, ay: q.y + margin, bx: p.x + margin, by: p.y + margin, color: rgb(color), start, width: o.width ?? 0.018, flow: o.flow ?? 0, alpha: o.alpha ?? 1, dashed: o.dashed ?? 0 };
    start += Math.hypot(p.x - q.x, p.y - q.y);
    return s;
  });
}
export const BAD_COLOR = '#ff4455';

// ── 관 (장치를 놓는 화면, PRD 5.4) ─────────────────────
const D4 = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** 관이 지나는 점: 출력 장치 테두리 → 칸 가운데들 → 입력 장치 테두리. 꺾이는 점만 남긴다 */
export function pipePoints(g: Grid, w: WireKey, path: readonly number[]): Pt[] {
  const a = srcEnd(g, w), b = dstEnd(g, w), n = g.size;
  if (!a || !b) return [];
  const c = (i: number): Pt => ({ x: (i % n) + 0.5, y: Math.floor(i / n) + 0.5 });
  let pts: Pt[];
  if (!path.length) {
    // 맞붙은 장치: 두 테두리 사이 짧은 토막
    const [bx, by] = a.body.find((_, i) => b.body.some(([x, y]) => x === a.front[i][0] && y === a.front[i][1])) ?? a.body[0];
    const p = { x: bx + 0.5 + D4[a.dir][0] * 0.38, y: by + 0.5 + D4[a.dir][1] * 0.38 };
    pts = [p, { x: p.x + D4[a.dir][0] * 0.24, y: p.y + D4[a.dir][1] * 0.24 }];
  } else {
    const s = c(path[0]), e = c(path[path.length - 1]);
    pts = [{ x: s.x - D4[a.dir][0] * 0.62, y: s.y - D4[a.dir][1] * 0.62 }, ...path.map(c), { x: e.x + D4[b.dir][0] * 0.62, y: e.y + D4[b.dir][1] * 0.62 }];
  }
  const same = (p: number, q: number) => Math.abs(p - q) < 1e-6;
  return pts.filter((p, i) => { const q = pts[i - 1], r = pts[i + 1]; return !q || !r || !((same(q.x, p.x) && same(p.x, r.x)) || (same(q.y, p.y) && same(p.y, r.y))); });
}
/** 관을 그린다. 바닥 띠 → 어두운 테두리 → 자원 색 관(흐르면 점이 흐른다) 순서. 교차 칸은 나중에 놓은 관이 위로 지난다.
 *  길이 없는 선은 두 포트 사이 빨간 점선. hot 은 마우스를 올린 관 (출발부터 도착까지 밝힌다) */
export function buildPipes(grid: Grid, ls: LinkStatus[], margin: number, hot: WireKey | null): Seg[] {
  const floor: Seg[] = [], rim: Seg[] = [], body: Seg[] = [], top: Seg[] = [], bad: Seg[] = [];
  const ok = pipesOf(grid).ok, n = grid.size;
  const draw = (pts: Pt[], color: string, flow: boolean, dashed: boolean, lit: boolean, into = { rim, body }) => {
    into.rim.push(...segments(pts, '#04070f', margin, { width: 0.19 }));
    if (lit) into.body.push(...segments(pts, '#ffffff', margin, { width: 0.21, alpha: 0.35 }));
    into.body.push(...segments(pts, color, margin, { width: 0.15, flow: flow ? 1 : 0, dashed: dashed ? 1 : 0 }));
  };
  for (const w of grid.wires) {
    const l = ls.find((x) => sameWire(x, w)), lit = !!hot && sameWire(hot, w);
    if (!ok.has(w) || !w.path) {
      // 길이 없다: 두 끝을 빨간 점선으로 (흐르지 않는다)
      const a = srcEnd(grid, w), b = dstEnd(grid, w);
      if (!a || !b) continue;
      const p = a.front[0], q = b.front[0];
      bad.push(...segments([{ x: p[0] + 0.5 - D4[a.dir][0] * 0.4, y: p[1] + 0.5 - D4[a.dir][1] * 0.4 }, { x: q[0] + 0.5 + D4[b.dir][0] * 0.4, y: q[1] + 0.5 + D4[b.dir][1] * 0.4 }], BAD_COLOR, margin, { width: lit ? 0.05 : 0.03, dashed: 1 }));
      continue;
    }
    const pts = pipePoints(grid, w, w.path), color = l?.bad ? BAD_COLOR : l?.res ? RES_COLOR[l.res] : '#8fb4e8';
    floor.push(...segments(pts, '#4a72c8', margin, { width: 0.4, alpha: 0.09 }));
    draw(pts, color, (l?.flow ?? 0) > 0, !!l?.bad, lit);
  }
  // 교차 칸: 마지막에 지나간 다른 흐름의 관을 그 칸만 한 번 더 그린다
  for (const [cell, uses] of pipesOf(grid).at) {
    if (uses.every((u) => sameFlow(u.w, uses[0].w))) continue;
    const u = uses[uses.length - 1], l = ls.find((x) => sameWire(x, u.w)), d = D4[u.inD], x = (cell % n) + 0.5, y = Math.floor(cell / n) + 0.5;
    draw([{ x: x - d[0] * 0.5, y: y - d[1] * 0.5 }, { x: x + d[0] * 0.5, y: y + d[1] * 0.5 }], l?.bad ? BAD_COLOR : l?.res ? RES_COLOR[l.res] : '#8fb4e8', (l?.flow ?? 0) > 0, !!l?.bad, !!hot && sameWire(hot, u.w), { rim: top, body: top });
  }
  return [...floor, ...rim, ...body, ...top, ...bad];
}
/** 미리보기: 반투명 관. 길이 없으면 빨갛다 */
export function ghostPipe(grid: Grid, w: WireKey, path: readonly number[] | null, margin: number, to: Pt | null): Seg[] {
  if (!path) return to ? segments([outPoint(grid, w.from, w.out), to], BAD_COLOR, margin, { width: 0.04, dashed: 1 }) : [];
  const pts = pipePoints(grid, w, path);
  return [...segments(pts, '#04070f', margin, { width: 0.19, alpha: 0.5 }), ...segments(pts, '#e8f2ff', margin, { width: 0.15, alpha: 0.55, flow: 1 })];
}
/** 손으로 그리는 중인 칸들 (아직 끝나지 않은 관) */
export function ghostCells(grid: Grid, w: WireKey, cells: readonly number[], margin: number, tip: Pt): Seg[] {
  const a = srcEnd(grid, w), n = grid.size;
  if (!a) return [];
  const c = (i: number): Pt => ({ x: (i % n) + 0.5, y: Math.floor(i / n) + 0.5 });
  const start = cells.length ? c(cells[0]) : tip;
  const pts = [{ x: start.x - D4[a.dir][0] * 0.62, y: start.y - D4[a.dir][1] * 0.62 }, ...cells.map(c)];
  if (!cells.length) pts.push(tip);
  return [...segments(pts, '#04070f', margin, { width: 0.19, alpha: 0.5 }), ...segments(pts, '#e8f2ff', margin, { width: 0.15, alpha: 0.7, flow: 1 })];
}
export function buildWires(grid: Grid, ls: LinkStatus[], margin: number, all: boolean, focus: Set<number>): Seg[] {
  const out: Seg[] = [];
  for (const l of ls) {
    const near = focus.has(l.from) || focus.has(l.to);
    const color = l.bad ? BAD_COLOR : l.res ? RES_COLOR[l.res] : '#8fb4e8';
    if (all || near) {
      // 구역 사이 길도 관과 같은 모양: 어두운 테두리 + 자원 색 + 흐르는 점 (PRD 5.4)
      const path = route(grid, l), alpha = focus.size && !near ? 0.35 : 1;
      out.push(...segments(path, '#04070f', margin, { width: 0.05, alpha }));
      out.push(...segments(path, color, margin, { width: 0.034, flow: l.flow > 0 ? 1 : 0, alpha, dashed: l.bad ? 1 : 0 }));
    }
  }
  return out;
}
export const ghostTile = (x: number, y: number, look: { icon: number; color: string }, ports: [number, number, number, number], manual: boolean, ok: boolean): Tile =>
  ({ x, y, scale: 1, icon: look.icon, color: rgb(look.color), act: 0.4, kind: manual ? 1 : 0, ports, alpha: 0.6, blocked: ok ? 0 : 1 });
