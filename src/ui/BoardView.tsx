import { useEffect, useRef } from 'preact/hooks';
import { BASIC_STORAGE_CAP, GEN_RES, RES_NAME, SYMBOL, isManual, isManualGen, type Res } from '../core/data';
import { RESULT, anchorOf, hasCel, hasOutput, inPorts, links, midIndex, portSide, supplyId, type Design, type Grid, type Wire } from '../core/design';
import { isPipeGrid, pipesAt, srcEnd } from '../core/pipe';
import { mainProduct } from '../core/analysis';
import { CELESTIALS, celNeed } from '../core/celestial';
import { drawCel } from './celIcons';
import * as E from '../core/edit';
import { acceptsItem, analysisOf, autoTap, boost, cometMult, dragItem, dropLoose, envOf, pending, startMaking, storeTotal, surgeOf, type Loose } from '../core/game';
import { fmt, fmtPct } from '../core/format';
import { EXPAND_SHOW, store } from '../app/store';
import { RES_COLOR, chipText, deviceLook } from '../render/colors';
import { portsOf, resImage } from '../render/icons';
import { Renderer, type Seg, type Tile } from '../render/renderer';
import { BAD_COLOR, borderPort, buildItems, buildPipes, buildTiles, buildWires, fillLevel, ghostCells, ghostPipe, ghostTile, item, SHOWN, queuePos, stockKinds, stockPos, outPoint, route, segments, sidePoint, type Pt } from './scene';
import { guide } from './guide';
import { px } from './px';

interface Drag {
  kind: 'item' | 'loose' | 'move' | 'area' | 'fill' | 'wire' | 'pipe';
  /** 관 고치기: 끌고 있는 관 */
  pipe?: Wire;
  /** 관 직접 그리기: 지나온 칸들 (출력 앞 칸부터) */
  cells?: number[];
  loose?: Loose;
  from: Pt; now: Pt; moved: boolean;
  cell: number; index: number; done: Set<number>; warned: boolean;
  /** 이번 끌기에서 놓은 수 */
  placed?: number;
  /** 여럿을 고른 채 그중 하나를 끌면 함께 옮긴다 */
  group?: number[];
  /** 떠 있는 쿼크가 있는 동안은 영역 선택을 하지 않는다. 놓친 끌기가 조립기를 고르지 않게 */
  noArea?: boolean;
}
/** 판이 드러나는 시간 (ms) */
const REVEAL_MS = 1500;
const images = new Map<string, HTMLImageElement>();
function image(url: string) {
  let i = images.get(url);
  if (!i) { i = new Image(); i.src = url; images.set(url, i); }
  return i;
}

/** 지금 보는 단의 판 하나. 판 전체(main)면 장치마다 살아 있는 상태가 있고, 구역 안이면 테두리에 공급 · 결과 포트가 있다 */
export function BoardView({ cell, margin, onSupply }: { cell: number; margin: number; onSupply?: (port: number) => void }) {
  const glRef = useRef<HTMLCanvasElement>(null), txRef = useRef<HTMLCanvasElement>(null), boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null), mouse = useRef<Pt | null>(null), energyAt = useRef(0), wheelAt = useRef(0);
  const main = !store.view.length;
  const place = () => store.place;
  const active = () => !store.screen && !store.dialog && !store.locked;
  const grid = (): Grid => E.gridAt(store.game, place());
  const size = grid().size, span = (size + margin * 2) * cell;
  /** 테두리 포트 화살표는 칸 크기와 상관없이 같은 픽셀 크기 (10 × 10 의 칸 약 90px 기준) */
  const pk = Math.min(1, 90 / cell);

  const pos = (e: PointerEvent | MouseEvent): Pt => { const r = glRef.current!.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * (size + margin * 2) - margin, y: ((e.clientY - r.top) / r.height) * (size + margin * 2) - margin }; };
  /** 누른 칸. 큰 천체 조립기가 덮은 칸이면 그 조립기 칸 */
  const rawAt = (p: Pt) => (p.x >= 0 && p.y >= 0 && p.x < size && p.y < size ? Math.floor(p.y) * size + Math.floor(p.x) : -1);
  const cellAt = (p: Pt) => { const i = rawAt(p); return i >= 0 ? anchorOf(grid(), i) : -1; };
  const portAt = (p: Pt): number | null => {
    if (main) return null;
    for (const id of [supplyId(0), supplyId(1), supplyId(2), RESULT]) { const q = borderPort(size, id, 0.42 * pk); if (Math.hypot(p.x - q.x, p.y - q.y) < 0.45 * pk) return id; }
    return null;
  };
  const areaOf = (d: Drag) => {
    const out: number[] = [], c = (v: number) => Math.max(0, Math.min(size - 1, Math.floor(v)));
    for (let y = c(Math.min(d.from.y, d.now.y)); y <= c(Math.max(d.from.y, d.now.y)); y++)
      for (let x = c(Math.min(d.from.x, d.now.x)); x <= c(Math.max(d.from.x, d.now.x)); x++) out.push(y * size + x);
    return out;
  };
  const itemAt = (p: Pt) => {
    const i = cellAt(p), d = i >= 0 ? grid().cells[i] : null;
    if (!main || !d || !isManual(d.kind) || isManualGen(d.kind)) return null;
    let best = -1, near = 0.13;
    const all = store.game.rt[i]!.queue;
    all.forEach((_, k) => { if (d.kind === 'manual_assembler' && k >= SHOWN) return; const q = queuePos(d.kind, k, all.length), r = Math.hypot((p.x % 1) - q.x, (p.y % 1) - q.y); if (r < near) { near = r; best = k; } });
    return best >= 0 ? { cell: i, index: best } : null;
  };
  /** 수동 생성기는 왼쪽으로 누르면 만들고, 메뉴는 오른쪽으로 누를 때만 뜬다 */
  const isGen = (i: number) => store.isManualGen(i);
  /** 핵자 조립기는 끌어도 옮겨진다 */
  const isAsm = (i: number) => main && i >= 0 && grid().cells[i]?.kind === 'manual_assembler';
  /** 장치 좌클릭: 고르지 않고 빨리 만들기 · 클릭 가속만 한다. 메뉴는 우클릭 */
  const press = (i: number) => { store.sel = []; if (grid().cells[i]?.kind === 'celestial') { store.openCel(); return; } if (main) boost(store.game, i); };
  const make = (i: number) => {
    const g = store.game;
    boost(g, i);
    if (!startMaking(g, i) && g.rt[i]!.queue.length >= g.stats.output_queue) {
      // 이어진 핵자 조립기가 일하는 중이면 병목은 조립기다: 그 조립기를 번쩍이고 누르라고 알린다
      const asm = g.last.links.filter((l) => l.from === i && g.main.cells[l.to]?.kind === 'manual_assembler').map((l) => l.to).find((a) => g.rt[a]!.making >= 0);
      if (asm !== undefined) { store.flash = { cell: asm, until: performance.now() + 2000 }; store.toast('조립기가 밀렸다 — 일하는 조립기를 누르면 빨리 만든다', 'warn'); }
      else store.toast('가득 쌓였다. 출력을 이으면 비워진다', 'warn');
    }
    store.sel = [];
    store.notify();
  };
  const looseAt = (p: Pt) => {
    // 움직이는 대상이라 넉넉하게: 누른 곳에서 반 칸 안이면 잡는다
    let best: Loose | null = null, near = 0.5;
    if (main) for (const l of store.game.loose) { const d = Math.hypot(p.x - l.x, p.y - l.y); if (d < near) { near = d; best = l; } }
    return best;
  };
  /** 이 칸을 지나는 관 (나중에 놓은 것). 장치를 놓는 화면에서만 */
  const pipeAt = (p: Pt): Wire | null => {
    const i = rawAt(p);
    if (i < 0 || !isPipeGrid(grid()) || grid().cells[anchorOf(grid(), i)]) return null;
    const u = pipesAt(grid(), i);
    return u.length ? u[u.length - 1].w : null;
  };
  const wireAt = (p: Pt) => {
    if (isPipeGrid(grid())) return pipeAt(p);
    let best: ReturnType<typeof links>[number] | null = null, near = 0.12;
    for (const l of links(grid())) {
      const r = route(grid(), l);
      for (let i = 1; i < r.length; i++) {
        const a = r[i - 1], b = r[i], dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
        const d = Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
        if (d < near) { near = d; best = l; }
      }
    }
    return best;
  };
  /** 겨눈 입력 포트 */
  const nearPort = (p: Pt, i: number) => {
    const d = grid().cells[i];
    if (!d) return -1;
    // 포트를 겨눠 누른 것만 친다. 장치를 아무 데나 누르면 알맞은 입력을 골라 준다
    return inPorts(d).find((q) => { const c = sidePoint(i, portSide(d, q), size, 0.4, d.span ?? 1); return Math.hypot(p.x - c.x, p.y - c.y) < 0.16; }) ?? -1;
  };
  /** 끌거나 겨눈 만큼의 칸 간격 */
  const offset = (from: number, to: number) => ({ dx: (to % size) - (from % size), dy: Math.floor(to / size) - Math.floor(from / size) });
  const shifted = (list: number[], dx: number, dy: number) => list.map((c) => c + dy * size + dx);
  const moveGroup = (list: number[], from: number, to: number) => {
    const { dx, dy } = offset(from, to), f = E.moveMany(store.game, place(), list, dx, dy);
    if (f) store.fail(f); else store.sel = shifted(list.filter((c) => grid().cells[c + dy * size + dx]), dx, dy);
    return !f;
  };
  const fill = (d: Drag, i: number) => {
    if (i < 0 || d.done.has(i) || !store.placing) return;
    // 스페이스를 누르고 있지 않으면 하나만 놓는다
    if (!store.keepPlacing && d.placed) return;
    d.done.add(i);
    const f = E.place(store.game, place(), i, store.placing);
    if (!f) d.placed = (d.placed ?? 0) + 1;
    if (f && !(f === 'occupied' && d.done.size > 1) && !d.warned) { d.warned = true; store.fail(f); }
    store.notify();
  };

  const down = (e: PointerEvent) => {
    if (!active()) return;
    // 맥의 Ctrl+클릭도 오른쪽 클릭이다
    if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
      const i = cellAt(pos(e)), busy = !!store.mode || store.pasting;
      drag.current = null;
      if (!busy) store.sel = i >= 0 && grid().cells[i] ? [i] : [];
      store.setTool('select');
      return;
    }
    if (e.button === 0 && store.mode) {
      const p = pos(e), i = cellAt(p), m = store.mode;
      if (m.kind === 'zone') {
        // 구역 복사: 누른 칸에 붙인다. Shift 를 누른 채면 이어서 붙인다
        if (i < 0) return;
        const f = E.pasteZone(store.game, place(), i, m.src);
        if (f) store.fail(f); else if (!e.shiftKey) store.mode = null;
        store.notify();
      } else if (m.kind === 'move') {
        if (i < 0) return;
        if (m.cells) { if (moveGroup(m.cells, m.cell, i)) store.mode = null; }
        else {
          const f = E.move(store.game, place(), m.cell, i);
          if (f) store.fail(f); else { store.mode = null; store.sel = isGen(i) ? [] : [i]; }
        }
        store.notify();
      } else if (portAt(p) === RESULT) store.linkTo(RESULT);
      else if (i >= 0 && grid().cells[i]) store.linkTo(i, nearPort(p, i));
      else store.toast('받을 장치를 누르면 이어진다');
      return;
    }
    if (e.button !== 0) return;
    const p = pos(e), i = cellAt(p);
    mouse.current = p;
    glRef.current!.setPointerCapture(e.pointerId);
    const base: Drag = { kind: 'area', from: p, now: p, moved: false, cell: i, index: -1, done: new Set(), warned: false };
    if (store.pasting && store.clip) {
      const f = E.paste(store.game, place(), store.clip, Math.floor(p.x), Math.floor(p.y));
      if (f) store.fail(f);
      store.notify();
    } else if (store.tool === 'place' && store.placing) { drag.current = { ...base, kind: 'fill' }; fill(drag.current, i); }
    else if ((store.tool === 'wire' || store.tool === 'select') && pipeAt(p) && !looseAt(p)) drag.current = { ...base, kind: 'pipe', pipe: pipeAt(p)! };
    else if (store.tool === 'wire') {
      const port = portAt(p), from = port ?? i;
      // 빈 곳에서 끌면 영역 선택이다. 여럿을 골라 한꺼번에 이을 때 쓴다
      const source = port !== null ? port !== RESULT : i >= 0 && !!grid().cells[i];
      drag.current = source ? { ...base, kind: 'wire', cell: from, cells: [] } : base;
    }
    else if (store.tool === 'demolish') drag.current = base;
    else {
      const port = portAt(p);
      if (port !== null && port !== RESULT) { onSupply?.(-port - 2); return; }
      const l = looseAt(p), it = itemAt(p);
      // 고른 장치를 끌면 옮긴다. 구역이 생기기 전(공간 확장 2 전)에는 고르지 않아도 된다. 구역은 옮기지 않는다
      const movable = !store.zoneLevel && i >= 0 && grid().cells[i] && ((store.sel.length === 1 && store.sel[0] === i) || !store.has('expand_2') || isAsm(i));
      const group = !l && i >= 0 && store.sel.length > 1 && store.sel.includes(i) ? store.sel.slice() : undefined;
      if (group) drag.current = { ...base, kind: 'move', group };
      else if (!l && isGen(i)) { make(i); drag.current = base; }
      else if (l) { l.held = true; drag.current = { ...base, kind: 'loose', loose: l }; }
      else drag.current = it ? { ...base, kind: 'item', ...it } : movable ? { ...base, kind: 'move' } : { ...base, noArea: store.game.loose.length > 0 };
    }
  };
  const move = (e: PointerEvent) => {
    const p = pos(e), d = drag.current;
    mouse.current = p;
    if (!d) return;
    if (d.kind === 'fill') {
      // 빠르게 끌어도 사이 칸을 건너뛰지 않는다
      const n = Math.ceil(Math.hypot(p.x - d.now.x, p.y - d.now.y) * 3) || 1;
      for (let k = 1; k <= n; k++) fill(d, cellAt({ x: d.now.x + ((p.x - d.now.x) * k) / n, y: d.now.y + ((p.y - d.now.y) * k) / n }));
    }
    if (d.kind === 'wire' && d.cells && isPipeGrid(grid())) {
      // 마우스가 지나는 빈 칸을 따라 관을 그린다. 빠르게 끌어도 사이 칸을 건너뛰지 않고, 되돌아가면 거기까지 지운다
      const n = Math.ceil(Math.hypot(p.x - d.now.x, p.y - d.now.y) * 3) || 1;
      for (let k = 1; k <= n; k++) trace(d, rawAt({ x: d.now.x + ((p.x - d.now.x) * k) / n, y: d.now.y + ((p.y - d.now.y) * k) / n }));
    }
    d.now = p;
    if (Math.hypot(p.x - d.from.x, p.y - d.from.y) * cell > 5) d.moved = true;
  };
  /** 직접 그리기에 칸 하나를 더한다. 첫 칸은 출력 바로 앞이어야 하고, 그 뒤는 앞 칸과 맞닿아야 한다 */
  const trace = (d: Drag, i: number) => {
    const g = grid(), list = d.cells!;
    if (i < 0 || g.cells[anchorOf(g, i)]) return;
    const at = list.indexOf(i);
    if (at >= 0) { list.length = at + 1; return; }
    if (!list.length) {
      const a = srcEnd(g, { from: d.cell, to: RESULT, port: 0, out: E.planOut(store.game, place(), d.cell) });
      if (a && a.front.some(([x, y]) => y * size + x === i)) list.push(i);
      return;
    }
    const last = list[list.length - 1];
    if (Math.abs((last % size) - (i % size)) + Math.abs(Math.floor(last / size) - Math.floor(i / size)) === 1) list.push(i);
  };
  const up = (e: PointerEvent) => {
    const d = drag.current, g = store.game;
    drag.current = null;
    if (!d) return;
    // 하나 놓으면 배치를 끝낸다. 스페이스를 누른 채면 이어서 놓는다
    if (d.kind === 'fill' && d.placed && !store.keepPlacing) { store.setTool('select'); return; }
    const p = pos(e), i = cellAt(p);
    d.now = p;
    const refused = '지금은 그 재료가 들어갈 자리가 없다';
    if (d.kind === 'loose') { if (!dropLoose(g, d.loose!, p.x, p.y)) store.toast(refused, 'warn'); }
    else if (d.kind === 'move' && d.group) {
      if (d.moved) { if (i >= 0 && i !== d.cell) moveGroup(d.group, d.cell, i); }
      else if (isGen(d.cell)) make(d.cell);
      else press(d.cell);
    } else if (d.kind === 'move') {
      if (!d.moved) press(d.cell);
      else if (i >= 0 && i !== d.cell) { const f = E.move(g, place(), d.cell, i); if (f) store.fail(f); else store.sel = [i]; }
    } else if (d.kind === 'item') {
      if (d.moved && i >= 0) {
        if (g.main.cells[i] && !dragItem(g, d.cell, d.index, i) && i !== d.cell) store.toast(refused, 'warn');
      } else if (!d.moved) press(d.cell);
    } else if (d.kind === 'pipe') {
      // 끌면 그 칸을 지나게 다시 그린다. 연결 도구로 누르기만 하면 끊는다
      if (d.moved) { const c = rawAt(p); if (c >= 0) { const err = E.reroute(g, place(), d.pipe!, c); if (err) store.toast(err, 'warn'); } }
      else if (store.tool === 'wire') E.disconnect(g, place(), d.pipe!);
    } else if (d.kind === 'wire') {
      if (!d.moved) {
        const w = wireAt(p);
        if (w) E.disconnect(g, place(), w);
        else store.sel = i >= 0 && grid().cells[i] && !isGen(i) ? [i] : [];
      } else {
        const port = portAt(p), to = port === RESULT ? RESULT : i;
        if (to !== -1 || port === RESULT) {
          // 여럿을 골라 둔 채로 그중 하나에서 끌면 한꺼번에 잇는다
          const many = store.sel.includes(d.cell) && store.sel.length > 1;
          const from = many ? store.sel.filter((s) => s !== to && grid().cells[s] && hasOutput(grid().cells[s]!)) : [d.cell];
          let err: string | null = null;
          // 손으로 그린 칸이 있으면 그 끝에서 이어 그린다 (하나만 이을 때)
          for (const f of from) err = E.connect(g, place(), f, to, to >= 0 ? nearPort(p, to) : -1, undefined, !many && d.cells?.length ? d.cells : undefined) ?? err;
          if (err) store.toast(err, 'warn');
        }
      }
    } else if (d.kind === 'area' && d.noArea && d.moved) {
      store.sel = [];
    } else if (d.kind === 'area') {
      const region = d.moved;
      const list = region ? areaOf(d) : i >= 0 ? [i] : [];
      const pipe = !region && store.tool === 'demolish' ? pipeAt(p) : null;
      if (pipe) E.disconnect(g, place(), pipe); // 관 칸을 누르면 그 연결이 통째로 끊긴다
      else if (store.tool === 'demolish') store.fail(E.remove(g, place(), list));
      else {
        const w = store.tool === 'wire' && !d.moved ? wireAt(p) : null;
        if (w) E.disconnect(g, place(), w);
        else if (!region && store.tool === 'select' && store.zoneLevel) {
          // 구역을 누르면 한 단 아래로. 항성 조립기는 상세를 연다
          if (i >= 0 && grid().cells[i]?.kind === 'celestial') store.openCel(); else if (i >= 0) store.enter(i);
        } else if (!region && store.tool === 'select') { if (i >= 0 && grid().cells[i]?.kind === 'celestial') { store.sel = []; store.openCel(); } else if (i >= 0 && grid().cells[i] && !isGen(i)) press(i); else store.sel = []; }
        else store.sel = list.length === 1 && isGen(list[0]) ? [] : list.filter((c) => grid().cells[c]);
      }
    }
    store.notify();
  };
  /** 1단 화면: 판 바깥에 이웃 구역의 맞닿은 가장자리 한 줄을 흐리게 (UI U5.6). 포트 바깥이 무엇과 이어졌는지 보인다 */
  const neighborEdges = (): Tile[] => {
    const g = store.game, v = store.view, parent = E.gridAt(g, store.place, v.length - 1), n = parent.size, i = v[v.length - 1], out: Tile[] = [];
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = (i % n) + dx, y = Math.floor(i / n) + dy, c = x >= 0 && y >= 0 && x < n && y < n ? parent.cells[y * n + x] : null;
      if (!c?.design) continue;
      const d = c.design, r = analysisOf(g, d).grid;
      for (const t of buildTiles(g, d, r, false, margin, new Set())) {
        const cx = Math.round(t.x - margin - 0.5), cy = Math.round(t.y - margin - 0.5);
        // 이쪽 판과 맞닿은 줄만: 왼쪽 이웃이면 그 판의 맨 오른쪽 열을 판 왼쪽 바깥(−1)에
        if (dx && cx !== (dx < 0 ? size - 1 : 0)) continue;
        if (dy && cy !== (dy < 0 ? size - 1 : 0)) continue;
        out.push({ ...t, x: dx ? t.x + (dx < 0 ? -size : size) : t.x, y: dy ? t.y + (dy < 0 ? -size : size) : t.y, alpha: 0.28, blocked: 0, selected: 0 });
      }
    }
    return out;
  };
  /** 휠: 내리면 한 단 위로, 구역 위에서 올리면 그 구역으로 (UI U5.6) */
  const wheel = (e: WheelEvent) => {
    if (!active() || Math.abs(e.deltaY) < 8 || performance.now() - wheelAt.current < 350) return;
    wheelAt.current = performance.now();
    if (e.deltaY > 0) store.up();
    else if (store.zoneLevel) { const i = cellAt(pos(e)); if (i >= 0 && grid().cells[i]?.kind !== 'celestial') store.enter(i); }
  };

  useEffect(() => {
    const r = new Renderer(glRef.current!), ctx = txRef.current!.getContext('2d')!;
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      draw(r, ctx, now);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); r.dispose(); };
  }, [size, cell]);

  /** 처음에는 판 없이 핵자 조립기와 떠다니는 쿼크만 — 광활한 우주. 수동 쿼크 생성기를 사면 판이 서서히 드러난다 (UI U4) */
  const reveal = useRef<{ closed: boolean; at: number | null }>({ closed: false, at: null });
  const boardFade = (now: number) => {
    const r = reveal.current, open = !main || store.game.stage > 0 || (store.game.levels.manual_quark_generator ?? 0) > 0;
    if (!open) { r.closed = true; r.at = null; return 0; }
    if (r.at === null) r.at = r.closed ? now : -1e9; // 이미 산 판을 열었으면 바로 다 보인다
    const t = Math.min(1, (now - r.at) / REVEAL_MS);
    return t * t * (3 - 2 * t);
  };
  /** 미리보기 경로는 판 · 선 · 겨눈 칸이 같으면 다시 찾지 않는다 */
  const routeCache = useRef<{ grid: Grid | null; map: Map<string, number[] | null> }>({ grid: null, map: new Map() });
  const previewRoute = (w: Wire, o: { via?: number; prefix?: readonly number[] } = {}) => {
    const c = routeCache.current, gr = grid();
    if (c.grid !== gr) { c.grid = gr; c.map.clear(); }
    const key = `${w.from},${w.to},${w.port},${w.out ?? ''}|${o.via ?? ''}|${o.prefix?.join('.') ?? ''}`;
    if (!c.map.has(key)) c.map.set(key, E.previewPipe(store.game, place(), w, o));
    return c.map.get(key)!;
  };
  function draw(r: Renderer, ctx: CanvasRenderingContext2D, now: number) {
    const g = store.game, gr = grid(), p = place(), on = active();
    if (gr.size !== size) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(span * dpr);
    r.resize(W, W);
    const res = main ? g.last : analysisOf(g, gr as Design).grid;
    const m = mouse.current, hover = on && m ? cellAt(m) : -1, d = drag.current;
    const hx = hover >= 0 ? hover % size : 0, hy = hover >= 0 ? Math.floor(hover / size) : 0;
    // 클릭 자동화: 끌고 있지 않을 때 올려 둔 칸을 저절로 누른다 (간격 제한은 코어가 지킨다)
    if (main && hover >= 0 && !d && store.tool === 'select') autoTap(g, hover);
    if (store.hoverCell !== hover) store.hoverCell = hover;
    const sel = new Set(store.sel);
    const tiles = buildTiles(g, gr, res, main, margin, sel);
    if (!main && !store.zoneLevel) tiles.unshift(...neighborEdges());
    const focus = new Set(sel);
    if (hover >= 0 && gr.cells[hover]) focus.add(hover);
    const showAll = store.showWires || (on && store.tool === 'wire');
    // 장치를 놓는 화면은 관(늘 보인다, 장치 밑), 구역 화면은 구역 사이 길 (PRD 5.4)
    const piped = isPipeGrid(gr), hotPipe = on && m && !d ? pipeAt(m) : d?.kind === 'pipe' ? d.pipe! : null;
    const pipes: Seg[] = piped ? buildPipes(gr, res.links, margin, hotPipe) : [];
    const wires: Seg[] = piped ? [] : buildWires(gr, res.links, margin, showAll, focus);
    const items = main ? buildItems(g, margin, d?.kind === 'item' && d.moved ? { cell: d.cell, index: d.index } : null) : [];
    const extra: Tile[] = [];
    const labels: { x: number; y: number; text: string; warn?: boolean }[] = [];
    if (hotPipe && m && !d) {
      // 관에 마우스를 올리면 흐르는 양
      const l = res.links.find((x) => x.from === hotPipe.from && x.to === hotPipe.to && x.port === hotPipe.port && (x.out ?? -1) === (hotPipe.out ?? -1));
      labels.push({ x: m.x, y: m.y - 0.45, text: l?.res && l.flow > 0 ? `${RES_NAME[l.res]} ${fmt(l.flow, store.settings.notation)}/초` : l?.bad ? '흐르지 않는다' : '흐르는 것 없음', warn: !l || !!l.bad });
    }
    const spots: number[] = [];

    if (on && hover >= 0 && store.mode?.kind === 'zone') {
      // 구역 복사의 그림자와 값 (빈 칸은 가격 합, 찬 칸은 차액)
      const src = E.copySource(store.mode.src), cost = E.zoneCost(g, p, hover, src), ok = !E.fitFail(g, p, src) && !hasCel(gr.cells[hover]);
      const look = deviceLook(src, analysisOf(g, src.design!).outRes);
      extra.push({ ...ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, look, portsOf(src), false, ok && cost <= g.energy), kind: 3, fill: fillLevel(src.design!, g.stats.device_limit) });
      labels.push({ x: hx + 0.5, y: hy - 0.06, text: cost > 0 ? `비용 ${fmt(cost, store.settings.notation)}` : cost < 0 ? `환불 ${fmt(-cost, store.settings.notation)}` : '무료', warn: cost > g.energy });
    } else if (on && hover >= 0 && store.pasting && store.clip) {
      const at = E.clipCells(store.clip, size, hx, hy);
      store.clip.cells.forEach((c, k) => {
        const ok = at[k] >= 0 && !gr.cells[at[k]] && !E.fitFail(g, p, c.d) && !E.clipOver(g, p, store.clip!);
        extra.push(ghostTile(hx + c.x + 0.5 + margin, hy + c.y + 0.5 + margin, deviceLook(c.d, null), portsOf(c.d), isManual(c.d.kind), ok));
      });
      const cost = E.clipCost(store.clip), over = E.clipOver(g, p, store.clip);
      // 한도를 넘으면 넘는 장치 수를 그림자 위에 쓴다 (PRD 4.1)
      labels.push({ x: hx + store.clip.w / 2, y: hy - 0.12, text: over ? `장치 한도 ${over}대 초과` : cost ? `비용 ${fmt(cost, store.settings.notation)}` : '무료', warn: over > 0 || cost > g.energy });
    } else if (on && store.tool === 'place' && store.placing?.kind === 'celestial') {
      // 천체 설계도: 놓을 수 있는 빈자리를 점선으로, 마우스 자리에 크기만큼 그림자 (UI 11.3)
      const d = store.placing, k = d.span ?? 1, fit = !E.fitFail(g, p, d);
      // 서로 겹치지 않는 빈자리만 점선으로 (왼쪽 위부터)
      const taken = new Set<number>();
      if (fit) for (let i = 0; i < gr.cells.length; i++) {
        const at = E.roomFor(gr, i, d) ? E.footprint(gr, i, d) : null;
        if (at && at.every((c) => !taken.has(c))) { spots.push(i); at.forEach((c) => taken.add(c)); }
      }
      if (hover >= 0) {
        const raw = m ? rawAt(m) : hover, rx = raw % size, ry = Math.floor(raw / size);
        extra.push({ ...ghostTile(rx + k / 2 + margin, ry + k / 2 + margin, deviceLook(d, null), portsOf(d), false, fit && E.roomFor(gr, raw, d)), scale: k });
        labels.push({ x: rx + k / 2, y: ry - 0.06, text: '무료' });
      }
    } else if (on && hover >= 0 && store.tool === 'place' && store.placing && !gr.cells[hover]) {
      const cost = E.placeCost(g, p, store.placing);
      extra.push(ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, deviceLook(store.placing, null), portsOf(store.placing), isManual(store.placing.kind), cost <= g.energy && store.usable(store.placing) && !pipesAt(gr, hover).length));
      labels.push({ x: hx + 0.5, y: hy - 0.06, text: cost ? `비용 ${fmt(cost, store.settings.notation)}` : '무료', warn: cost > g.energy });
    }
    if (d?.kind === 'pipe' && d.moved && hover >= 0) {
      // 관 고치기 미리보기: 마우스 칸을 지나는 새 길
      const c = m ? rawAt(m) : -1;
      wires.push(...ghostPipe(gr, d.pipe!, c >= 0 ? previewRoute(d.pipe!, { via: c }) : null, margin, m));
    }
    if (d?.kind === 'wire' && d.moved && piped && d.cells) {
      // 직접 그리기 미리보기: 그린 칸 + 받을 장치 위면 그 끝에서 이어 그린 길
      const port = portAt(d.now), to = port === RESULT ? RESULT : hover;
      const plan = (to >= 0 || port === RESULT) && to !== d.cell ? E.planWire(g, p, d.cell, to, to >= 0 && m ? nearPort(m, to) : -1) : null;
      if (plan && typeof plan !== 'string') wires.push(...ghostPipe(gr, plan, previewRoute(plan, d.cells.length ? { prefix: d.cells } : {}), margin, d.now));
      else wires.push(...ghostCells(gr, { from: d.cell, to: RESULT, port: 0, out: E.planOut(g, p, d.cell) }, d.cells, margin, d.now));
    } else if (d?.kind === 'wire' && d.moved) {
      const src = d.cell >= 0 ? gr.cells[d.cell] : (d.cell !== RESULT && gr.supply?.[-d.cell - 2]) || null;
      if (src) {
        const many = sel.has(d.cell) && sel.size > 1, port = portAt(d.now), to = port === RESULT ? RESULT : hover;
        const fine = to === RESULT ? port === RESULT : to >= 0 && to !== d.cell && 'port' in E.pickPort(g, gr, d.cell, to);
        for (const f of many ? [...sel] : [d.cell]) {
          if (f >= 0 && !hasOutput(gr.cells[f]!)) continue;
          const a = outPoint(gr, f);
          wires.push(...segments([a, d.now], fine ? '#e8f2ff' : to >= 0 && gr.cells[to] && to !== d.cell ? BAD_COLOR : '#8fb4e8', margin, { flow: 1, width: 0.022 }));
        }
      }
    }
    const group = store.mode?.kind === 'move' ? store.mode.cells : d?.kind === 'move' && d.moved ? d.group : undefined;
    const ghost = store.mode?.kind === 'move' ? store.mode.cell : d?.kind === 'move' && d.moved ? d.cell : -1;
    if (on && group && ghost >= 0 && hover >= 0 && hover !== ghost) {
      // 함께 옮길 장치들의 그림자. 하나라도 못 놓으면 모두 붉다
      const { dx, dy } = offset(ghost, hover), set = new Set(group);
      const at = group.map((c) => ({ c, x: (c % size) + dx, y: Math.floor(c / size) + dy }));
      const ok = at.every((q) => q.x >= 0 && q.y >= 0 && q.x < size && q.y < size && (!gr.cells[q.y * size + q.x] || set.has(q.y * size + q.x)));
      for (const q of at) { const c = gr.cells[q.c]; if (c && q.x >= 0 && q.y >= 0 && q.x < size && q.y < size) extra.push(ghostTile(q.x + 0.5 + margin, q.y + 0.5 + margin, deviceLook(c, null), portsOf(c), isManual(c.kind), ok)); }
    } else if (on && ghost >= 0 && hover >= 0 && gr.cells[ghost] && hover !== ghost) {
      const c = gr.cells[ghost]!;
      extra.push(ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, deviceLook(c, null), portsOf(c), isManual(c.kind), !gr.cells[hover]));
    }
    const tileAt = (i: number) => tiles.find((x) => Math.floor(x.x - margin - (x.scale - 1) / 2) === i % size && Math.floor(x.y - margin - (x.scale - 1) / 2) === Math.floor(i / size));
    const glow = 0.5 + 0.5 * Math.sin(now / 160) ** 2;
    if (main && store.flash && now < store.flash.until) { const t = tileAt(store.flash.cell); if (t) t.selected = glow; }
    if (on && store.mode?.kind === 'link') {
      const from = store.mode.from;
      // 이을 수 있는 장치를 밝히고, 나머지는 흐리게
      gr.cells.forEach((c, i) => { const t = c && tileAt(i); if (t) { t.blocked = 0; if (from.includes(i)) t.selected = 1; else if ('port' in E.pickPort(g, gr, from[0], i)) t.selected = glow; else t.alpha = 0.4; } });
      const end = m && portAt(m) === RESULT ? borderPort(size, RESULT, 0.12) : m;
      const to = m && portAt(m) === RESULT ? RESULT : hover;
      if (piped && end && (to >= 0 || to === RESULT) && !from.includes(to)) {
        // 받을 장치 위: 자동 경로 미리보기 (길이 없으면 빨간 점선)
        for (const f of from) { const plan = E.planWire(g, p, f, to, to >= 0 && m ? nearPort(m, to) : -1); if (typeof plan !== 'string') wires.push(...ghostPipe(gr, plan, previewRoute(plan), margin, end)); }
      } else if (end) for (const f of from) wires.push(...segments([outPoint(gr, f), end], '#e8f2ff', margin, { flow: 1, width: 0.022 }));
    }
    if ((d?.kind === 'item' || d?.kind === 'loose') && d.moved) {
      const q = d.loose?.res ?? g.rt[d.cell]?.queue[d.index];
      if (q) {
        items.push({ res: q, tile: item(q, d.now.x + margin, d.now.y + margin, 0.36) });
        g.main.cells.forEach((c, i) => { const t = c && acceptsItem(g, i, q) ? tileAt(i) : null; if (t) t.selected = glow; });
      }
    }
    r.draw({ size, margin, time: now / 1000, grid: true, gridFade: boardFade(now), zone: store.zoneLevel, hover: hover >= 0 ? { x: hx, y: hy } : null, tiles: [...tiles, ...extra], wires, pipes, items: items.map((x) => x.tile) });

    // 글자는 위에 겹친 2D 캔버스에 쓴다
    const cv = ctx.canvas;
    if (cv.width !== W) { cv.width = W; cv.height = W; }
    const k = cell * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.setTransform(k, 0, 0, k, margin * k, margin * k);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const text = (s: string, x: number, y: number, h: number, color: string, w = 700) => {
      ctx.font = `${w} 100px "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif`;
      ctx.save(); ctx.translate(x, y); ctx.scale(h / 100, h / 100); ctx.fillStyle = color; ctx.fillText(s, 0, 4); ctx.restore();
    };
    const badge = (s: string, x: number, y: number, h: number, color: string) => {
      ctx.font = '700 100px system-ui, sans-serif';
      const w = (ctx.measureText(s).width / 100) * h + h * 0.7;
      ctx.fillStyle = 'rgba(6,12,28,.88)'; ctx.strokeStyle = color; ctx.lineWidth = 0.012;
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - h * 0.72, w, h * 1.44, h * 0.4); ctx.fill(); ctx.stroke();
      text(s, x, y, h, color);
    };
    gr.cells.forEach((c, i) => {
      if (!c) return;
      const x = i % size, y = Math.floor(i / size), o = res.cells[i]?.out?.res;
      if (main && c.kind === 'manual_assembler' && g.rt[i]!.queue.length > SHOWN) badge(`${g.rt[i]!.queue.length} / ${g.stats.output_queue}`, x + 0.5, y + 0.86, 0.12, '#dbe9ff');
      if (main && c.kind === 'manual_storage') badge(`${Math.floor(storeTotal(g.rt[i]!))} / ${BASIC_STORAGE_CAP}`, x + 0.5, y + 0.83, 0.12, '#dbe9ff');
      if (c.kind === 'assembler' && c.recipe) badge(SYMBOL[c.recipe], x + 0.78, y + 0.22, 0.12, RES_COLOR[c.recipe]);
      if (c.kind === 'void_out' && c.res) badge(SYMBOL[c.res], x + 0.78, y + 0.22, 0.12, RES_COLOR[c.res]);
      if (c.kind === 'storage' && o) badge(SYMBOL[o], x + 0.78, y + 0.22, 0.12, RES_COLOR[o]);
      if (c.kind === 'celestial') celTile(x, y, c.span ?? 1);
      // 천체 조립기가 든 구역은 썸네일 모서리에 작은 천체 (UI U5.6)
      else if (c.kind === 'zone' && hasCel(c) && store.game.cel.k < CELESTIALS.length) drawCel(ctx, store.game.cel.k, x + 0.17, y + 0.17, 0.2, undefined, 1.6);
    });
    // 설계도를 놓을 수 있는 빈자리
    if (spots.length) {
      const k = store.placing?.span ?? 1;
      ctx.setLineDash([0.08, 0.07]); ctx.strokeStyle = 'rgba(190,215,255,.75)'; ctx.lineWidth = 0.025;
      for (const i of spots) { ctx.beginPath(); ctx.roundRect((i % size) + 0.06, Math.floor(i / size) + 0.06, k - 0.12, k - 0.12, 0.12); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    if (main && on) for (const i of guide(store)?.cells ?? []) {
      const k = (now / 1400) % 1, o = 0.04 + 0.16 * k;
      ctx.strokeStyle = `rgba(190,220,255,${(1 - k) * 0.95})`; ctx.lineWidth = 0.035;
      ctx.beginPath(); ctx.roundRect((i % size) - o + 0.04, Math.floor(i / size) - o + 0.04, 0.92 + o * 2, 0.92 + o * 2, 0.16); ctx.stroke();
    }
    // 초당 생산량: 자동 장치 칸 아래쪽 테두리에 꼬리표. 칸 크기와 상관없이 같은 픽셀 크기. 내보내지 못하면 빨간 "멈춤"
    gr.cells.forEach((c, i) => {
      if (!c) return;
      if (c.kind === 'zone' && !c.design!.cells.some((x) => x)) return;
      const st = res.cells[i];
      // 구역: 결과를 이어 보냈으면 결과 꼬리표, 아니면 안에서 주로 만드는 것의 초당 생산량 (멈춤으로 보이지 않게)
      const sending = c.kind === 'zone' && res.links.some((l) => l.from === i && !l.bad);
      const made = c.kind === 'zone' && !sending ? mainProduct(c.design!, envOf(g)) : null;
      const want: Res | null | undefined = c.kind === 'assembler' ? c.recipe : c.kind === 'void_out' ? c.res : c.kind === 'zone' ? made ?? st?.out?.res ?? analysisOf(g, c.design!).outRes : GEN_RES[c.kind];
      if (!want || isManual(c.kind)) return;
      // 순수 생성기는 내보내지 못해도 만드는 속도를 그대로 쓴다. 조립기 등은 실제로 내보내는 양
      // 혜성 가속 중이면 판 전체가 가속된다: 꼬리표 앞에 ×배율, 테두리 금색 (UI 11.8)
      const comet = cometMult(g), k = main ? surgeOf(g, i) : 1, gen = c.kind.startsWith('gen_');
      const rate = gen ? (c.kind === 'gen_electron' ? g.stats.electron_production : g.stats.quark_production) * k * comet : made ? res.cellFx[i]?.made[made] ?? 0 : st?.out?.rate ?? 0;
      if (made && !(rate > 1e-12)) return;
      const stop = !(rate > 1e-12);
      const u = 1 / cell, cx = (i % size) + 0.5, cy = Math.floor(i / size) + 0.965;
      // 구역 꼬리표에는 결과물 기호도 쓴다 (`H 3.2e12/초`)
      const label = stop ? '멈춤' : `${comet > 1 ? `×${comet} ` : ''}${c.kind === 'zone' ? `${SYMBOL[want]} ` : ''}${fmt(rate, store.settings.notation)}/초`, fh = 12 * u;
      ctx.font = '700 100px "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
      const tw = (ctx.measureText(label).width / 100) * fh, dot = 3.5 * u, pad = 7 * u, gap = 5 * u, h = 18 * u;
      const w = pad * 2 + dot * 2 + gap + tw, x0 = cx - w / 2, color = RES_COLOR[want];
      const hot = (k > 1 || comet > 1) && !stop;
      ctx.fillStyle = 'rgba(8,14,30,.94)'; ctx.strokeStyle = stop ? '#ff6b78' : hot ? '#ffc861' : 'rgba(130,160,210,.35)'; ctx.lineWidth = (stop || hot ? 1.5 : 1) * u;
      ctx.beginPath(); ctx.roundRect(x0, cy - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x0 + pad + dot, cy, dot, 0, Math.PI * 2); ctx.fill();
      text(label, x0 + pad + dot * 2 + gap + tw / 2, cy, fh, stop ? '#ff8f99' : hot ? '#ffd98a' : '#e8f2ff');
    });
    // 생산 대기: 칸 위쪽 테두리에 띠. 막대는 만드는 중인 것의 진행, 숫자는 그 뒤에 기다리는 수.
    // 칸 크기와 상관없이 같은 픽셀 크기로 그린다. 쉬면 숨기고, 대기열이 가득이면 테두리가 금색
    if (main) g.main.cells.forEach((c, i) => {
      const q = c && pending(g, i);
      if (!q || (q.progress < 0 && !q.wait)) return;
      const u = 1 / cell, cx = (i % size) + 0.5, cy = Math.floor(i / size) + 0.035;
      const label = `×${q.wait}`, fh = 12 * u;
      ctx.font = '700 100px system-ui, sans-serif';
      const tw = (ctx.measureText(label).width / 100) * fh, bw = 24 * u, bh = 5 * u, pad = 7 * u, gap = 6 * u, h = 18 * u;
      const w = pad * 2 + bw + gap + tw, x0 = cx - w / 2;
      const full = q.full ? '#ffc861' : null, color = q.res ? RES_COLOR[q.res] : '#ffd84a';
      ctx.fillStyle = 'rgba(8,14,30,.94)'; ctx.strokeStyle = full ?? 'rgba(130,160,210,.35)'; ctx.lineWidth = (full ? 1.5 : 1) * u;
      ctx.beginPath(); ctx.roundRect(x0, cy - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(120,150,200,.22)';
      ctx.beginPath(); ctx.roundRect(x0 + pad, cy - bh / 2, bw, bh, bh / 2); ctx.fill();
      if (q.progress > 0) { ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x0 + pad, cy - bh / 2, Math.max(bh, bw * q.progress), bh, bh / 2); ctx.fill(); }
      text(label, x0 + pad + bw + gap + tw / 2, cy, fh, full ?? '#e8f2ff');
    });
    if (main) g.main.cells.forEach((c, i) => {
      if (c?.kind !== 'manual_assembler') return;
      stockKinds(g.rt[i]!.stock).forEach(([, n], k) => { const q = stockPos(k); text(String(n), (i % size) + q.x + 0.085, Math.floor(i / size) + q.y, 0.1, '#e8f2ff'); });
    });
    for (const it of items) { const s = chipText(it.res); if (s) text(s, it.tile.x - margin, it.tile.y - margin, it.tile.scale * 0.42, '#fff'); }
    if (d && d.kind === 'area' && d.moved && !d.noArea) {
      const list = areaOf(d), x0 = list[0] % size, y0 = Math.floor(list[0] / size), last = list[list.length - 1], bad = store.tool === 'demolish';
      ctx.strokeStyle = bad ? '#ff6b78' : '#cfe3ff'; ctx.fillStyle = bad ? 'rgba(255,70,90,.14)' : 'rgba(140,190,255,.13)'; ctx.lineWidth = 0.025;
      const w = (last % size) - x0 + 1, h = Math.floor(last / size) - y0 + 1;
      ctx.fillRect(x0, y0, w, h); ctx.strokeRect(x0, y0, w, h);
      if (bad) labels.push({ x: x0 + w / 2, y: y0 + h / 2 + 0.14, text: `환불 ${fmt(list.reduce((s, c) => s + E.refundOf(g, p, c), 0), store.settings.notation)}` });
    } else if (on && store.tool === 'demolish' && hover >= 0 && gr.cells[hover]) labels.push({ x: hx + 0.5, y: hy - 0.02, text: `환불 ${fmt(E.refundOf(g, p, hover), store.settings.notation)}` });

    if (!main) {
      for (const id of [supplyId(0), supplyId(1), supplyId(2), RESULT]) {
        const q = borderPort(size, id, 0.42 * pk), port = -id - 2, rs = id === RESULT ? res.out?.res ?? null : gr.supply![port];
        const color = rs ? RES_COLOR[rs] : '#5d78a8', ang = id === RESULT || port === 2 ? 0 : port === 0 ? Math.PI / 2 : -Math.PI / 2;
        const hot = on && m && portAt(m) === id;
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(ang); ctx.scale(pk, pk);
        ctx.beginPath(); ctx.moveTo(-0.3, -0.21); ctx.lineTo(0.14, -0.21); ctx.lineTo(0.34, 0); ctx.lineTo(0.14, 0.21); ctx.lineTo(-0.3, 0.21); ctx.closePath();
        ctx.fillStyle = hot ? 'rgba(60,100,170,.9)' : 'rgba(12,22,48,.94)'; ctx.strokeStyle = color; ctx.lineWidth = 0.022; ctx.fill(); ctx.stroke(); ctx.restore();
        const chip = rs && chipText(rs);
        if (chip) text(chip, q.x, q.y, 0.19 * pk, color);
        else if (rs) { const im = image(resImage(rs)); if (im.complete) ctx.drawImage(im, q.x - 0.19 * pk, q.y - 0.19 * pk, 0.38 * pk, 0.38 * pk); } else if (id !== RESULT) text('+', q.x, q.y, 0.26 * pk, '#9db8e6');
        const lx = port === 0 || port === 1 ? q.x + 0.5 * pk : q.x, ly = port === 0 || port === 1 ? q.y : q.y - 0.34 * pk;
        text(id === RESULT ? '결과' : '공급', lx, ly, 0.15 * pk, '#9db8e6', 600);
      }
    } else {
      // 자동 장치는 1초마다 그 1초 동안 낸 에너지(= 초당 에너지)를 띄운다. 손으로 만든 것은 만들 때마다 뜬다
      if (now - energyAt.current >= 1000) {
        energyAt.current = now;
        // 구역 화면은 같은 값이 칸마다 떠서 이름표를 가린다. 판 전체 합계 하나만 판 위쪽 가운데에 띄운다
        const each = g.main.cells.map((c, i) => (c && !isManual(c.kind) ? g.last.cellFx[i]?.energy ?? 0 : 0));
        if (store.zoneLevel) { const e = each.reduce((a, b) => a + b, 0); if (e > 1e-9) store.floats.push({ cell: -1, text: `+${fmt(e, store.settings.notation)}/초`, born: now, color: '#ffd84a' }); }
        else each.forEach((e, i) => { if (e > 1e-9) store.floats.push({ cell: i, text: `+${fmt(e, store.settings.notation)}`, born: now, color: '#ffd84a' }); });
      }
      store.floats = store.floats.filter((f) => now - f.born < 900);
      for (const f of store.floats) {
        const t = Math.max(0, (now - f.born) / 900);
        ctx.globalAlpha = 1 - t * t;
        // 칸 크기와 상관없이 같은 픽셀 크기 (구역 화면은 칸이 크다)
        if (f.cell < 0) text(f.text, size / 2, -Math.min(margin, 34 / cell) / 2, 20 / cell, f.color); // 판 테두리 바로 위라 떠오르지 않고 흐려지기만 한다
        // 클릭 강화 글자는 칸 위쪽 테두리의 대기 배지(진행 막대 · ×N)와 겹치지 않게 그 위에서 시작한다
        else text(f.text, (f.cell % size) + 0.5, Math.floor(f.cell / size) + (f.above ? -0.16 - 18 / cell : 0.32) - t * 0.35, Math.min(0.24, 22 / cell), f.color);
        ctx.globalAlpha = 1;
      }
    }
    for (const l of labels) badge(l.text, l.x, Math.max(-margin + 0.16, l.y), store.zoneLevel ? 0.1 : 0.16, l.warn ? '#ff8a94' : '#dbe9ff');
    if (main) expanding(ctx, now);
  }

  /** 천체 조립기: 실루엣이 가운데, 둘레 점선 원이 가운데부터 차오른다. 꼬리표에 이름과 % (UI 11.3) */
  function celTile(x: number, y: number, k: number) {
    const ctx = txRef.current!.getContext('2d')!, g = store.game, ck = g.cel.k;
    if (!CELESTIALS[ck]) return;
    const need = celNeed(ck), total = Object.values(need).reduce((a, b) => a + b, 0);
    const frac = Object.entries(need).reduce((a, [r, n]) => a + Math.min(n, g.cel.got[r as Res] ?? 0), 0) / total;
    const cx = x + k / 2, cy = y + k / 2 - 0.04 * k, R = 0.3 * k;
    ctx.save();
    ctx.fillStyle = 'rgba(159,184,216,.16)'; ctx.beginPath(); ctx.arc(cx, cy, R * Math.sqrt(frac), 0, 7); ctx.fill();
    ctx.setLineDash([0.05 * k, 0.04 * k]); ctx.strokeStyle = 'rgba(159,184,216,.6)'; ctx.lineWidth = 0.012 * k;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    if (frac > 0) { ctx.strokeStyle = '#cfe0ff'; ctx.lineWidth = 0.02 * k; ctx.beginPath(); ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); ctx.stroke(); }
    const flash = performance.now() - store.celFlash;
    if (flash < 3000) { const a = 1 - flash / 3000; ctx.strokeStyle = `rgba(200,225,255,${a})`; ctx.lineWidth = 0.04; ctx.beginPath(); ctx.roundRect(x - 0.1, y - 0.1, k + 0.2, k + 0.2, 0.2); ctx.stroke(); }
    ctx.restore();
    drawCel(ctx, ck, cx, cy, R * 1.25, undefined, 1.3);
    const u = 1 / cell, label = `${CELESTIALS[ck].name} ${fmtPct(frac)}`;
    ctx.font = '700 100px "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
    const fh = 13 * u, tw = (ctx.measureText(label).width / 100) * fh, h = 20 * u, w = tw + 16 * u, ly = y + k - 0.035 - h / 2;
    ctx.fillStyle = 'rgba(8,14,30,.94)'; ctx.strokeStyle = 'rgba(159,184,216,.7)'; ctx.lineWidth = u;
    ctx.beginPath(); ctx.roundRect(cx - w / 2, ly - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
    ctx.save(); ctx.translate(cx, ly); ctx.scale(fh / 100, fh / 100); ctx.fillStyle = '#dbe9ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, 0, 4); ctx.restore();
  }

  /** 확장 연출 (UI U5.7): 옛 판 자리가 판을 꽉 채운 데서 시작해 새 판까지 물러난다.
   *  2 부터는 먼저 옛 판 둘레에 테두리가 그려지고 포트가 돋아난다. 그동안 시뮬레이션은 돈다 */
  function expanding(ctx: CanvasRenderingContext2D, now: number) {
    const box = boxRef.current!, t = now - store.expandAt, s = store.expandStage;
    if (t >= EXPAND_SHOW || t < 0) { if (box.style.transform) box.style.transform = ''; return; }
    const m = midIndex(size), r = s === 1 ? { x: 2, w: 5 } : { x: m, w: 1 }, hold = s === 1 ? 0 : 800, run = 1000;
    const e = Math.min(1, Math.max(0, (t - hold) / run)), ease = 1 - (1 - e) ** 3;
    const k = (size / r.w) ** (1 - ease), M = margin * cell, off = M - k * (M + r.x * cell);
    box.style.transformOrigin = '0 0';
    box.style.transform = `translate(${off}px, ${off}px) scale(${k})`;
    if (s === 1) return;
    // 테두리 (0 ~ 0.4초) → 포트 (0.4 ~ 0.8초)
    const a = Math.min(1, t / 400), b = Math.min(1, Math.max(0, (t - 400) / 400)), x0 = r.x, w = r.w;
    ctx.strokeStyle = `rgba(150,200,255,${0.9 * a})`; ctx.lineWidth = 0.03 / k * size / 3;
    ctx.beginPath(); ctx.roundRect(x0 - 0.04, x0 - 0.04, w + 0.08, w + 0.08, 0.08); ctx.stroke();
    if (b > 0) {
      ctx.fillStyle = `rgba(150,200,255,${b})`;
      const tri = (cx: number, cy: number, dx: number, dy: number) => { const z = 0.08 * b; ctx.beginPath(); ctx.moveTo(cx + dx * z * 1.4, cy + dy * z * 1.4); ctx.lineTo(cx - dy * z, cy + dx * z); ctx.lineTo(cx + dy * z, cy - dx * z); ctx.closePath(); ctx.fill(); };
      tri(x0 + w / 2, x0 - 0.05, 0, 1); tri(x0 + w / 2, x0 + w + 0.05, 0, -1); tri(x0 - 0.05, x0 + w / 2, 1, 0); tri(x0 + w + 0.05, x0 + w / 2, 1, 0);
    }
  }

  return (
    <div ref={boxRef} class="board" style={px({ width: span, height: span })} data-testid="board" data-size={size} data-margin={margin} data-view={store.view.join('.')} onWheel={wheel}>
      <canvas ref={glRef} style={px({ width: span, height: span, cursor: store.tool === 'select' && !store.mode ? 'default' : 'crosshair' })}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { if (!drag.current) mouse.current = null; }}
        onPointerCancel={() => { if (drag.current?.loose) drag.current.loose.held = false; drag.current = null; }} onContextMenu={(e) => e.preventDefault()} />
      <canvas ref={txRef} class="text" style={px({ width: span, height: span })} />
    </div>
  );
}
