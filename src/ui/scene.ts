// 게임 상태 → 그릴 것. 상태를 바꾸지 않는다.
import { analyze, type Analysis, type GridResult, type LinkStatus } from '../core/analysis';
import { BASIC_STORAGE_CAP, isManual, type Res } from '../core/data';
import { deviceCount, dimOf, isEmptyZone, limitedDevices, links, outSide, portPoint, portSide, portSideOf, wireRoute, zoneCells, type Design, type Grid, type Wire } from '../core/design';
import { HEX_R, cornerDir, flowerR, flowerReach, toView, viewCenter, type Dim } from '../core/hex';
import { surgeLeft, envOf, makeTime, storeTotal, type Game, type Loose } from '../core/game';
import { RES_COLOR, deviceLook, resIcon, rgb } from '../render/colors';
import { portsOf } from '../render/icons';
import type { Seg, Tile } from '../render/renderer';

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

export function buildTiles(g: Game, grid: Grid, r: GridResult, main: boolean, margin: number, sel: Set<number>, path: readonly number[] = []): Tile[] {
  // 클릭 가속 남은 비율 (판 칸 · 구역 한 벌 안 칸 · 구역 칸 전체)
  const surge = (i: number) => (g.stats.auto_click > 0 ? Math.min(1, surgeLeft(g, path, i) / g.stats.auto_click) : 0);
  const tiles: Tile[] = [];
  grid.cells.forEach((d, i) => {
    if (!d || isEmptyZone(d)) return;
    const s = r.cells[i], rt = main ? g.rt[i] : null;
    if (d.kind === 'zone') {
      const out = analyze(d.design!, envOf(g)).outRes, look = deviceLook(d, out);
      tiles.push({
        x: viewCenter(dimOf(grid), i).x + margin, y: viewCenter(dimOf(grid), i).y + margin, scale: 1, icon: look.icon, color: rgb(look.color), kind: 3, fill: fillLevel(d.design!, g.stats.device_limit),
        act: Math.min(1, Math.max(0.5, (s?.act ?? 0) ** 0.5)), selected: sel.has(i) ? 1 : 0, phase: (i * 1.7) % 6.28, ports: portsOf(d),
        blocked: innerBlocked(d.design!, g) || (s && BLOCKED.includes(s.reason)) ? 1 : 0, surge: surge(i),
      });
      return;
    }
    const look = deviceLook(d, s?.out?.res ?? null);
    const manual = isManual(d.kind);
    const making = rt && rt.making >= 0;
    // 꽃모양 천체 조립기는 차지한 칸 전체에 걸쳐 크게 그린다
    const k = flowerR(d.span) * 2 + 1, c = viewCenter(dimOf(grid), i);
    tiles.push({
      x: c.x + margin, y: c.y + margin, scale: k, icon: look.icon, color: rgb(look.color),
      act: manual ? (making ? 1 : 0.25) : Math.min(1, Math.max(s?.reason === 'ok' ? 0.5 : 0, (s?.act ?? 0) ** 0.5)),
      selected: sel.has(i) ? 1 : 0, kind: manual ? 1 : 0, phase: (i * 1.7) % 6.28, ports: portsOf(d),
      progress: making ? Math.min(1, rt.making / makeTime(g, d.kind)) : 0,
      surge: surge(i),
      blocked: isBlocked(g, r, grid, i, main) && !sel.has(i) ? 1 : 0, dim: s?.reason === 'short' ? 1 : 0,
    });
  });
  return tiles;
}
export const item = (res: Res, x: number, y: number, scale: number, phase = 0): Tile =>
  ({ x, y, scale, icon: resIcon(res), color: rgb(RES_COLOR[res]), act: 1, kind: 2, phase });

/** 쌓인 낱개 · 홈 · 선을 타는 낱개 */
export function buildItems(g: Game, margin: number, hide: { cell: number; index: number } | null): { tile: Tile; res: Res }[] {
  const out: { tile: Tile; res: Res }[] = [], n = dimOf(g.main);
  g.main.cells.forEach((d, i) => {
    if (!d || !isManual(d.kind)) return;
    const c = viewCenter(n, i), rt = g.rt[i]!, ox = c.x - 0.5 + margin, oy = c.y - 0.5 + margin;
    rt.queue.forEach((res, k) => {
      if (d.kind === 'manual_assembler' && k >= SHOWN) return;
      if (hide && hide.cell === i && hide.index === k) return;
      const p = queuePos(d.kind, k, rt.queue.length);
      out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) });
    });
    if (d.kind === 'manual_assembler') stockKinds(rt.stock).forEach(([res], k) => { const p = stockPos(k); out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) }); });
    if (d.kind === 'manual_assembler') rt.slots.forEach((res, k) => { const p = slotPos(k); out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) }); });
  });
  g.loose.forEach((l: Loose, i) => { const v = toView(n, l); if (!l.held) out.push({ res: l.res, tile: item(l.res, v.x + margin, v.y + margin, 0.42 * (1 - (1 - Math.min(1, l.age / 0.5)) ** 3), i) }); });
  for (const f of g.flights) {
    const l = g.last.links.find((x) => x.from === f.from && x.to === f.to && x.port === f.port && (x.out ?? 0) === (f.out ?? 0));
    const path = l ? route(g.main, l) : [cellCenter(g.main, f.from), cellCenter(g.main, f.to)];
    const p = along(path, Math.min(1, f.t));
    out.push({ res: f.res, tile: item(f.res, p.x + margin, p.y + margin, 0.24) });
  }
  return out;
}

/** 자동 장치의 선을 타는 낱개 (ROADMAP B115). 코어 상태가 아니라 흐름(초당)에서 그리는 연출: 흐름이 클수록 많고 빠르며, FLOW_CAP 부터는 같다 */
export const FLOW_CAP = 6;
/** flowItems 가 낱개를 그리는 선: 한 종류가 흐르고, 수동 장치에서 나오지 않는다 (수동 장치의 낱개는 코어가 하나씩 옮긴다, flights) */
const carries = (grid: Grid, l: LinkStatus) => { const src = l.from >= 0 ? grid.cells[l.from] : null; return !!l.res && l.flow > 0 && !l.bad && !(src && isManual(src.kind)); };
export function flowItems(grid: Grid, ls: LinkStatus[], margin: number, time: number, all: boolean, focus: Set<number>): { tile: Tile; res: Res }[] {
  const out: { tile: Tile; res: Res }[] = [];
  for (const l of ls) {
    if (!carries(grid, l)) continue;
    if (!all && !focus.has(l.from) && !focus.has(l.to)) continue;
    const path = route(grid, l), len = path.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - path[i].x, p.y - path[i].y), 0);
    if (len <= 0) continue;
    const k = Math.min(1, l.flow / FLOW_CAP), rate = Math.min(l.flow, FLOW_CAP);
    // 초당 칸: 느린 흐름 2.5 → FLOW_CAP 에서 6. 낱개 사이는 속도 / 흐름, 너무 붙지 않게 0.3 칸 이상
    const v = 2.5 + 3.5 * k, gap = Math.max(0.3, v / rate);
    // 선마다 시작점을 엇갈려 모든 선이 같은 박자로 움직이지 않게
    const start = ((time * v + (l.from * 7.3 + l.to * 3.1 + l.port) * 0.37) % gap + gap) % gap;
    for (let d = start; d < len; d += gap) {
      const p = along(path, d / len);
      out.push({ res: l.res!, tile: item(l.res!, p.x + margin, p.y + margin, 0.26) });
    }
  }
  return out;
}

/** 칸 가운데 (화면 좌표) */
export const cellCenter = (g: Grid, i: number): Pt => viewCenter(dimOf(g), i);
/** 장치 변 side 쪽으로 가운데에서 r 만큼 (화면 좌표). 큰 장치는 꽃모양 바깥 변까지 */
export function sidePoint(g: Grid, i: number, side: number, r: number): Pt {
  // r 은 1칸 장치 기준. 큰 장치는 꽃모양 꼭짓점까지 늘어난 만큼 바깥으로
  const c = cellCenter(g, i), d = cornerDir(side), k = r - HEX_R + flowerReach(flowerR(g.cells[i]?.span), side);
  return { x: c.x + d.x * k, y: c.y + d.y * k };
}
/** 테두리 포트 자리 (화면 좌표). off 만큼 바깥으로 */
export function borderPort(size: Dim, id: number, off = 0): Pt {
  const q = toView(size, portPoint(size, id)), d = cornerDir(portSideOf(id));
  return { x: q.x + d.x * off, y: q.y + d.y * off };
}
/** 선이 나가는 자리 */
export const outPoint = (g: Grid, from: number, out?: number): Pt => (from >= 0 ? sidePoint(g, from, outSide(g.cells[from]!, out), HEX_R) : borderPort(dimOf(g), from));

type WireKey = Pick<Wire, 'from' | 'to' | 'port' | 'out'>;
const keyOf = (l: WireKey) => `${l.from},${l.to},${l.port},${l.out ?? 0}`;
export const sameWire = (a: WireKey, b: WireKey) => keyOf(a) === keyOf(b);
const routes = new WeakMap<Grid, Map<string, Pt[]>>();
/** 선이 지나는 길 (화면 좌표): 장치 사이 틈을 따라간다. 같은 틈을 지나는 다른 흐름은 나란히 비켜 선다 (PRD 5.4) */
export function route(g: Grid, l: WireKey): Pt[] {
  let seen = routes.get(g);
  if (!seen) routes.set(g, (seen = layWires(g)));
  let path = seen.get(keyOf(l));
  if (!path) seen.set(keyOf(l), (path = viewRoute(g, l as Wire)));
  return path;
}
/** 꼭짓점 포트에서 장치 쪽으로 꺾여 들어가는 짧은 토막의 장치 쪽 끝: 몸체 테두리 안쪽 (가운데에서 0.4) */
const PLUG = 0.4;
/** 화면 좌표 길. 장치 끝은 포트 쪽으로 꺾여 장치 몸체로 들어간다 — 틈을 따라가다 장치 앞에서 꺾어 꽂힌다.
 *  맞붙은 장치(두 포트가 한 점)는 두 토막이 곧게 이어진다 */
export function viewRoute(g: Grid, l: Pick<Wire, 'from' | 'to' | 'port' | 'out'>): Pt[] {
  const path = wireRoute(g, l as Wire).map((p) => toView(dimOf(g), p));
  const head = l.from >= 0 ? [sidePoint(g, l.from, outSide(g.cells[l.from]!, l.out), PLUG)] : [];
  const tail = l.to >= 0 ? [sidePoint(g, l.to, portSide(g.cells[l.to]!, l.port), PLUG)] : [];
  // 맞붙은 장치는 길이 한 점이다
  const mid = path.length > 1 && Math.hypot(path[0].x - path[path.length - 1].x, path[0].y - path[path.length - 1].y) < 1e-6 ? [path[0]] : path;
  return [...head, ...mid, ...tail];
}
/** 비켜 세우지 않을 점: 양 끝과 꺾여 들어가는 자리(틈 쪽 포트) */
const fixedAt = (l: Pick<Wire, 'from' | 'to'>, k: number, n: number) => k === 0 || k === n - 1 || (l.from >= 0 && k === 1) || (l.to >= 0 && k === n - 2);
/** 틈 한 줄에 나란히 설 때의 간격. 같은 입력으로 모이는 선은 한 줄로 겹친다 */
const LANE = 0.05, LANES = [0, 1, -1, 2, -2, 3, -3];
function layWires(g: Grid): Map<string, Pt[]> {
  const out = new Map<string, Pt[]>();
  const used = new Map<string, { group: string; lane: number }[]>();
  const pk = (p: Pt) => `${Math.round(p.x * 200)},${Math.round(p.y * 200)}`;
  for (const l of links(g)) {
    const path = viewRoute(g, l), group = `${l.to},${l.port}`;
    // 토막마다 차선을 정하고 그 수직 방향으로 옮긴다. 꺾이는 점은 앞뒤 토막의 옮김을 평균한다
    const offs = path.slice(1).map((q, k) => {
      const p = path[k], key = [pk(p), pk(q)].sort().join('|'), list = used.get(key) ?? [];
      const mine = list.find((u) => u.group === group);
      const lane = mine ? mine.lane : LANES.findIndex((_, n) => !list.some((u) => u.lane === n));
      if (!mine) { list.push({ group, lane: Math.max(0, lane) }); used.set(key, list); }
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1, s = LANES[Math.max(0, lane)] * LANE;
      // 방향과 상관없이 같은 쪽으로 비키게 정렬한 순서로 수직을 잡는다
      const [a, b] = pk(p) < pk(q) ? [p, q] : [q, p], nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
      return { x: nx * s, y: ny * s };
    });
    const moved = path.map((p, k) => {
      // 양 끝(포트)과 꺾이는 자리는 옮기지 않는다
      if (fixedAt(l, k, path.length)) return { ...p };
      const a = offs[k - 1], b = offs[k];
      return { x: p.x + (a.x + b.x) / 2, y: p.y + (a.y + b.y) / 2 };
    });
    out.set(keyOf(l), moved);
  }
  return out;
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

/** 끌고 있는 선 미리보기 */
export function ghostWire(pts: Pt[], ok: boolean, margin: number): Seg[] {
  return segments(pts, ok ? '#e8f2ff' : BAD_COLOR, margin, { width: 0.022, flow: 1, dashed: ok ? 0 : 1 });
}
/** 여러 종류가 섞여 흐르는 선(핵자 조립기 → 보관함 등)의 색. 가는 선에서도 보이게 밝게 */
export const MIXED_COLOR = '#d6e4ff';
/** 천체 목표 줄이 끊으라고 한 선 */
export const WARN_COLOR = '#ffa53d';
export interface WireLook {
  /** 선마다 지금 타고 가는 낱개의 자원 (keyOf) — 섞여 흐르는 선은 그 색으로 */
  flying?: Map<string, Res>;
  /** 빛낼 선 (천체 목표 줄이 끊으라고 한 선 등) */
  warn?: (l: WireKey) => boolean;
  /** 빛남의 세기 0 ~ 1 (깜빡임) */
  pulse?: number;
}
export const wireKey = keyOf;
/** 가는 자원 색 선 + 흐르는 점. all 이면 모든 선, 아니면 focus 에 닿은 선만. 모두 보일 때 focus 가 있으면 나머지는 흐리게. hot 은 마우스를 올린 선 */
export function buildWires(grid: Grid, ls: LinkStatus[], margin: number, all: boolean, focus: Set<number>, hot: WireKey | null = null, look: WireLook = {}): Seg[] {
  const under: Seg[] = [], out: Seg[] = [];
  for (const l of ls) {
    const near = focus.has(l.from) || focus.has(l.to), lit = !!hot && sameWire(hot, l), warn = !!look.warn?.(l);
    // 선 보기(L)를 끄면 고른 장치 · 마우스를 올린 장치에 닿은 선만 보인다. 빛낼 선은 늘 보인다
    if (!all && !near && !lit && !warn) continue;
    const ride = look.flying?.get(keyOf(l));
    // 끊으라는 선은 주황으로 깜빡인다
    const color = warn ? WARN_COLOR : l.bad ? BAD_COLOR : l.res ? RES_COLOR[l.res] : ride ? RES_COLOR[ride] : MIXED_COLOR;
    const path = route(grid, l), alpha = focus.size && !near && !lit && !warn ? 0.45 : 1;
    // 칸을 차지하지 않던 시절의 선과 같은 질감: 가는 자원 색 선 하나 + 은은한 번짐 + 흐르는 점. 마우스를 올리면 조금 굵게
    if (lit) under.push(...segments(path, '#ffffff', margin, { width: 0.03, alpha: 0.35 }));
    if (warn) under.push(...segments(path, WARN_COLOR, margin, { width: 0.07, alpha: 0.2 + 0.45 * (look.pulse ?? 1) }));
    // 낱개가 타고 가는 선(flowItems)에는 흐르는 점을 겹치지 않는다
    const dots = (l.flow > 0 && !carries(grid, l)) || ride;
    out.push(...segments(path, color, margin, { width: lit || warn ? 0.024 : 0.018, flow: dots ? 1 : 0, alpha, dashed: l.bad ? 1 : 0 }));
  }
  return [...under, ...out];
}
export const ghostTile = (x: number, y: number, look: { icon: number; color: string }, ports: number[], manual: boolean, ok: boolean): Tile =>
  ({ x, y, scale: 1, icon: look.icon, color: rgb(look.color), act: 0.4, kind: manual ? 1 : 0, ports, alpha: 0.6, blocked: ok ? 0 : 1 });
