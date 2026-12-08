// 게임 상태 → 그릴 것. 상태를 바꾸지 않는다.
import type { GridResult, LinkStatus } from '../core/analysis';
import { BASIC_STORAGE_CAP, MANUAL_TIME, isManual, type Res } from '../core/data';
import { RESULT, designId, outSide, portMid, portSide, supplyPort, type Grid } from '../core/design';
import { isOutdated } from '../core/edit';
import { storeTotal, type Game, type Loose } from '../core/game';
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

/** 판이 바뀌거나 청사진이 바뀔 때만 다시 센다 */
const oldCache = new WeakMap<Grid, { key: string; set: Set<number> }>();
export function outdatedCells(g: Game, grid: Grid): Set<number> {
  const key = g.blueprints.map((b) => `${b.id}:${designId(b.design)}`).join();
  let hit = oldCache.get(grid);
  if (!hit || hit.key !== key) {
    const set = new Set<number>();
    grid.cells.forEach((c, i) => { if (c?.design && isOutdated(g, c)) set.add(i); });
    oldCache.set(grid, (hit = { key, set }));
  }
  return hit.set;
}

/** 조립기 홈 · 쌓인 낱개의 막힘까지 본 상태 */
export function isBlocked(g: Game, r: GridResult, grid: Grid, i: number, main: boolean): boolean {
  const d = grid.cells[i]!, s = r.cells[i];
  if (d.kind === 'manual_storage') return main && storeTotal(g.rt[i]!) > BASIC_STORAGE_CAP - 1;
  if (isManual(d.kind)) return main && g.rt[i]!.queue.length >= g.stats.output_queue;
  return !!s && ['noOutput', 'noRecipe', 'noRes', 'blocked', 'voidFull', 'empty'].includes(s.reason) || (s?.reason === 'short' && s.act < 1e-6);
}

export function buildTiles(g: Game, grid: Grid, r: GridResult, main: boolean, margin: number, sel: Set<number>): Tile[] {
  const old = outdatedCells(g, grid), tiles: Tile[] = [];
  grid.cells.forEach((d, i) => {
    if (!d) return;
    const s = r.cells[i], look = deviceLook(d, s?.out?.res ?? null), rt = main ? g.rt[i] : null;
    const manual = isManual(d.kind);
    const making = rt && rt.making >= 0;
    tiles.push({
      x: (i % grid.size) + 0.5 + margin, y: Math.floor(i / grid.size) + 0.5 + margin, scale: 1, icon: look.icon, color: rgb(look.color),
      act: manual ? (making ? 1 : 0.25) : Math.min(1, Math.max(s?.reason === 'ok' ? 0.5 : 0, (s?.act ?? 0) ** 0.5)),
      selected: sel.has(i) ? 1 : 0, kind: manual ? 1 : 0, phase: (i * 1.7) % 6.28, ports: portsOf(d),
      progress: making ? Math.min(1, rt.making / MANUAL_TIME) : d.kind === 'star' && rt ? Math.min(1, rt.star / 1e57) : 0,
      blocked: isBlocked(g, r, grid, i, main) && !sel.has(i) ? 1 : 0, dim: s?.reason === 'short' ? 1 : 0, old: old.has(i) ? 1 : 0,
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
    if (d.kind === 'manual_assembler') rt.slots.forEach((res, k) => { const p = slotPos(k); out.push({ res, tile: item(res, ox + p.x, oy + p.y, p.s, k) }); });
  });
  g.loose.forEach((l: Loose, i) => { if (!l.held) out.push({ res: l.res, tile: item(l.res, l.x + margin, l.y + margin, 0.42 * (1 - (1 - Math.min(1, l.age / 0.5)) ** 3), i) }); });
  for (const f of g.flights) {
    const l = g.last.links.find((x) => x.from === f.from && x.to === f.to);
    const path = l ? route(g.main, l) : [center(g.main, f.from), center(g.main, f.to)];
    const p = along(path, Math.min(1, f.t));
    out.push({ res: f.res, tile: item(f.res, p.x + margin, p.y + margin, 0.24) });
  }
  return out;
}

const center = (g: Grid, i: number): Pt => ({ x: (i % g.size) + 0.5, y: Math.floor(i / g.size) + 0.5 });
const at = (g: Grid, i: number, side: number, r: number): Pt => { const c = center(g, i); return { x: c.x + DIR[side][0] * r, y: c.y + DIR[side][1] * r }; };
/** 테두리 포트 자리. 공급 0 · 1 · 2 = 위 · 아래 · 왼쪽, 결과 = 오른쪽 */
export function borderPort(size: number, id: number, off = 0): Pt {
  const m = portMid(size) + 0.5;
  if (id === RESULT) return { x: size + off, y: m };
  const p = supplyPort(id);
  return p === 0 ? { x: m, y: -off } : p === 1 ? { x: m, y: size + off } : { x: -off, y: m };
}

/** 칸 사이 틈을 따라가는 직각 경로 */
export function route(g: Grid, l: { from: number; to: number; port: number }): Pt[] {
  const s = l.from >= 0 ? outSide(g.cells[l.from]!) : [0, 2, 3][supplyPort(l.from)];
  const t = l.to >= 0 ? portSide(g.cells[l.to]!, l.port) : 1;
  const start = l.from >= 0 ? at(g, l.from, s, 0.45) : borderPort(g.size, l.from, 0.12);
  const end = l.to >= 0 ? at(g, l.to, t, 0.4) : borderPort(g.size, RESULT, 0.12);
  const a = l.from >= 0 ? at(g, l.from, s, 0.5) : borderPort(g.size, l.from);
  const b = l.to >= 0 ? at(g, l.to, t, 0.5) : borderPort(g.size, RESULT);
  // 겹치는 선이 서로 보이게 조금씩 비킨다
  const lane = (((((l.from + 9) * 7 + l.port * 3) % 5) + 5) % 5 - 2) * 0.028;
  const av = s % 2 === 1, bv = t % 2 === 1;
  if (av) a.x += lane; else a.y += lane;
  if (bv) b.x += lane; else b.y += lane;
  const line = (p: number, q: number) => Math.max(0, Math.min(g.size, Math.abs(p - q) < 0.01 ? Math.floor(p) : Math.round((p + q) / 2 + (p < q ? 0.01 : -0.01)))) + lane;
  const mid: Pt[] = [];
  if (av && bv) { if (Math.abs(a.x - b.x) > 0.01) { const y = line(a.y, b.y); mid.push({ x: a.x, y }, { x: b.x, y }); } }
  else if (!av && !bv) { if (Math.abs(a.y - b.y) > 0.01) { const x = line(a.x, b.x); mid.push({ x, y: a.y }, { x, y: b.y }); } }
  else mid.push(av ? { x: a.x, y: b.y } : { x: b.x, y: a.y });
  return [start, a, ...mid, b, end];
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
export function buildWires(grid: Grid, ls: LinkStatus[], margin: number, all: boolean, focus: Set<number>): Seg[] {
  const out: Seg[] = [];
  for (const l of ls) {
    const near = focus.has(l.from) || focus.has(l.to);
    const color = l.bad ? BAD_COLOR : l.res ? RES_COLOR[l.res] : '#8fb4e8';
    if (l.auto) {
      if (l.bad && !near && !all) continue;
      // 맞닿은 연결은 포트 사이의 작은 표식
      const p = route(grid, l);
      out.push(...segments([p[0], p[p.length - 1]], color, margin, { width: 0.045, alpha: l.bad ? 0.6 : 1 }));
    } else if (all || near) {
      out.push(...segments(route(grid, l), color, margin, { flow: l.flow > 0 ? 1 : 0, alpha: focus.size && !near ? 0.35 : 1, dashed: l.bad ? 1 : 0 }));
    }
  }
  return out;
}
export const ghostTile = (x: number, y: number, look: { icon: number; color: string }, ports: [number, number, number, number], manual: boolean, ok: boolean): Tile =>
  ({ x, y, scale: 1, icon: look.icon, color: rgb(look.color), act: 0.4, kind: manual ? 1 : 0, ports, alpha: 0.6, blocked: ok ? 0 : 1 });
