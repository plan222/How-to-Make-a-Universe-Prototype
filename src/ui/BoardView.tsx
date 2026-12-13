import { useEffect, useRef } from 'preact/hooks';
import { BASIC_STORAGE_CAP, GEN_RES, SYMBOL, isManual, isManualGen, type Res } from '../core/data';
import { RESULT, fits, hasOutput, inPorts, links, portSide, supplyId, type Design, type Grid } from '../core/design';
import { starPercent } from '../core/analysis';
import * as E from '../core/edit';
import { acceptsItem, analysisOf, autoTap, boost, dragItem, dropLoose, pending, startMaking, storeTotal, surgeOf, type Loose } from '../core/game';
import { fmt } from '../core/format';
import { store } from '../app/store';
import { RES_COLOR, chipText, deviceLook } from '../render/colors';
import { portsOf, resImage } from '../render/icons';
import { Renderer, type Seg, type Tile } from '../render/renderer';
import { BAD_COLOR, borderPort, buildItems, buildTiles, buildWires, ghostTile, item, SHOWN, queuePos, stockKinds, stockPos, outPoint, route, segments, sidePoint, type Pt } from './scene';
import { guide } from './guide';
import { px } from './px';

interface Drag {
  kind: 'item' | 'loose' | 'move' | 'area' | 'fill' | 'wire';
  loose?: Loose;
  from: Pt; now: Pt; moved: boolean;
  cell: number; index: number; done: Set<number>; warned: boolean;
  /** 이번 끌기에서 놓은 수 */
  placed?: number;
  /** 여럿을 고른 채 그중 하나를 끌면 함께 옮긴다 */
  group?: number[];
}
const images = new Map<string, HTMLImageElement>();
function image(url: string) {
  let i = images.get(url);
  if (!i) { i = new Image(); i.src = url; images.set(url, i); }
  return i;
}

/** 격자 하나. 메인 판과 펼침 창이 같은 조작을 쓴다 */
export function BoardView({ main, cell, margin, onSupply }: { main: boolean; cell: number; margin: number; onSupply?: (port: number) => void }) {
  const glRef = useRef<HTMLCanvasElement>(null), txRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null), mouse = useRef<Pt | null>(null), energyAt = useRef(0);
  const place = () => (main ? store.main : store.open!);
  const active = () => main === !store.open && !store.screen && !store.dialog;
  const grid = (): Grid => E.gridAt(store.game, place());
  const size = grid().size, span = (size + margin * 2) * cell;

  const pos = (e: PointerEvent | MouseEvent): Pt => { const r = glRef.current!.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * (size + margin * 2) - margin, y: ((e.clientY - r.top) / r.height) * (size + margin * 2) - margin }; };
  const cellAt = (p: Pt) => (p.x >= 0 && p.y >= 0 && p.x < size && p.y < size ? Math.floor(p.y) * size + Math.floor(p.x) : -1);
  const portAt = (p: Pt): number | null => {
    if (main) return null;
    for (const id of [supplyId(0), supplyId(1), supplyId(2), RESULT]) { const q = borderPort(size, id, 0.42); if (Math.hypot(p.x - q.x, p.y - q.y) < 0.45) return id; }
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
  /** 핵자 조립기도 왼쪽은 빨리 만들기만, 메뉴는 오른쪽 */
  const isAsm = (i: number) => main && i >= 0 && grid().cells[i]?.kind === 'manual_assembler';
  const hurry = (i: number) => { boost(store.game, i); store.sel = []; };
  const make = (i: number) => {
    const g = store.game;
    boost(g, i);
    if (!startMaking(g, i) && g.rt[i]!.queue.length >= g.stats.output_queue) store.toast('가득 쌓였다. 출력을 이으면 비워진다', 'warn');
    store.sel = [];
    store.notify();
  };
  const looseAt = (p: Pt) => {
    let best: Loose | null = null, near = 0.32;
    if (main) for (const l of store.game.loose) { const d = Math.hypot(p.x - l.x, p.y - l.y); if (d < near) { near = d; best = l; } }
    return best;
  };
  const wireAt = (p: Pt) => {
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
    return inPorts(d).find((q) => { const c = sidePoint(i, portSide(d, q), size, 0.4); return Math.hypot(p.x - c.x, p.y - c.y) < 0.16; }) ?? -1;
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
    if (main && store.open && !store.screen && !store.dialog) { store.closeAll(); return; }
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
      if (m.kind === 'move') {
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
    else if (store.tool === 'wire') {
      const port = portAt(p), from = port ?? i;
      // 빈 곳에서 끌면 영역 선택이다. 여럿을 골라 한꺼번에 이을 때 쓴다
      const source = port !== null ? port !== RESULT : i >= 0 && !!grid().cells[i];
      drag.current = source ? { ...base, kind: 'wire', cell: from } : base;
    }
    else if (store.tool === 'demolish') drag.current = base;
    else {
      const port = portAt(p);
      if (port !== null && port !== RESULT) { onSupply?.(-port - 2); return; }
      const l = looseAt(p), it = itemAt(p);
      // 고른 장치를 끌면 옮긴다. 영역 선택이 열리기 전에는 고르지 않아도 된다
      const movable = i >= 0 && grid().cells[i] && ((store.sel.length === 1 && store.sel[0] === i) || !store.has('warp_1') || isAsm(i));
      const group = !l && i >= 0 && store.sel.length > 1 && store.sel.includes(i) ? store.sel.slice() : undefined;
      if (group) drag.current = { ...base, kind: 'move', group };
      else if (!l && isGen(i)) { make(i); drag.current = base; }
      else if (l) { l.held = true; drag.current = { ...base, kind: 'loose', loose: l }; }
      else drag.current = it ? { ...base, kind: 'item', ...it } : movable ? { ...base, kind: 'move' } : base;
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
    d.now = p;
    if (Math.hypot(p.x - d.from.x, p.y - d.from.y) * cell > 5) d.moved = true;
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
      else if (isAsm(d.cell)) hurry(d.cell);
      else { store.sel = [d.cell]; if (main) boost(g, d.cell); }
    } else if (d.kind === 'move') {
      if (!d.moved) { if (isAsm(d.cell)) hurry(d.cell); else { store.sel = [d.cell]; if (main) boost(g, d.cell); } }
      else if (i >= 0 && i !== d.cell) { const f = E.move(g, place(), d.cell, i); if (f) store.fail(f); else store.sel = [i]; }
    } else if (d.kind === 'item') {
      if (d.moved && i >= 0) {
        if (g.main.cells[i] && !dragItem(g, d.cell, d.index, i) && i !== d.cell) store.toast(refused, 'warn');
      } else if (!d.moved) { if (isAsm(d.cell)) hurry(d.cell); else { store.sel = [d.cell]; boost(g, d.cell); } }
    } else if (d.kind === 'wire') {
      if (!d.moved) {
        const w = wireAt(p);
        if (w && !w.auto) E.disconnect(g, place(), w);
        else if (w?.auto) store.toast('맞닿아 이어진 연결은 장치를 돌리면 끊긴다');
        else store.sel = i >= 0 && grid().cells[i] && !isGen(i) ? [i] : [];
      } else {
        const port = portAt(p), to = port === RESULT ? RESULT : i;
        if (to !== -1 || port === RESULT) {
          // 여럿을 골라 둔 채로 그중 하나에서 끌면 한꺼번에 잇는다
          const many = store.sel.includes(d.cell) && store.sel.length > 1;
          const from = many ? store.sel.filter((s) => s !== to && grid().cells[s] && hasOutput(grid().cells[s]!)) : [d.cell];
          let err: string | null = null;
          for (const f of from) err = E.connect(g, place(), f, to, to >= 0 ? nearPort(p, to) : -1) ?? err;
          if (err) store.toast(err, 'warn');
        }
      }
    } else if (d.kind === 'area') {
      const region = d.moved;
      const list = region ? areaOf(d) : i >= 0 ? [i] : [];
      if (store.tool === 'demolish') store.fail(E.remove(g, place(), list));
      else {
        const w = store.tool === 'wire' && !d.moved ? wireAt(p) : null;
        if (w && !w.auto) E.disconnect(g, place(), w);
        else if (!region && store.tool === 'select' && isAsm(i)) hurry(i);
        else {
          store.sel = list.length === 1 && isGen(list[0]) ? [] : list.filter((c) => grid().cells[c]);
          if (!region && main && store.tool === 'select' && store.sel.includes(i)) boost(g, i);
        }
      }
    }
    store.notify();
  };
  const dbl = (e: MouseEvent) => {
    if (!active() || store.tool !== 'select') return;
    const i = cellAt(pos(e));
    if (i >= 0 && grid().cells[i]?.kind === 'warp') store.openCell(i);
  };

  useEffect(() => {
    const r = new Renderer(glRef.current!), ctx = txRef.current!.getContext('2d')!;
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!main && !store.open) return;
      draw(r, ctx, now);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); r.dispose(); };
  }, [size, cell]);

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
    const sel = new Set(main === !store.open ? store.sel : []);
    const tiles = buildTiles(g, gr, res, main, margin, sel);
    const focus = new Set(sel);
    if (hover >= 0 && gr.cells[hover]) focus.add(hover);
    const showAll = store.showWires || (on && store.tool === 'wire');
    const wires: Seg[] = buildWires(gr, res.links, margin, showAll, focus);
    const items = main ? buildItems(g, margin, d?.kind === 'item' && d.moved ? { cell: d.cell, index: d.index } : null) : [];
    const extra: Tile[] = [];
    const labels: { x: number; y: number; text: string; warn?: boolean }[] = [];

    if (on && hover >= 0 && store.pasting && store.clip) {
      const at = E.clipCells(store.clip, size, hx, hy);
      store.clip.cells.forEach((c, k) => {
        const ok = at[k] >= 0 && !gr.cells[at[k]] && fits(gr, c.d);
        extra.push(ghostTile(hx + c.x + 0.5 + margin, hy + c.y + 0.5 + margin, deviceLook(c.d, null), portsOf(c.d), isManual(c.d.kind), ok));
      });
      const cost = E.clipCost(p, store.clip);
      labels.push({ x: hx + store.clip.w / 2, y: hy - 0.12, text: cost ? `비용 ${fmt(cost, store.settings.notation)}` : '무료', warn: cost > g.energy });
    } else if (on && hover >= 0 && store.tool === 'place' && store.placing && !gr.cells[hover]) {
      const cost = E.placeCost(g, p, store.placing);
      extra.push(ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, deviceLook(store.placing, null), portsOf(store.placing), isManual(store.placing.kind), cost <= g.energy && fits(gr, store.placing)));
      labels.push({ x: hx + 0.5, y: hy - 0.06, text: cost ? `비용 ${fmt(cost, store.settings.notation)}` : '무료', warn: cost > g.energy });
    }
    if (d?.kind === 'wire' && d.moved) {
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
    const tileAt = (i: number) => tiles.find((x) => Math.floor(x.x - margin) === i % size && Math.floor(x.y - margin) === Math.floor(i / size));
    const glow = 0.5 + 0.5 * Math.sin(now / 160) ** 2;
    if (on && store.mode?.kind === 'link') {
      const from = store.mode.from;
      // 이을 수 있는 장치를 밝히고, 나머지는 흐리게
      gr.cells.forEach((c, i) => { const t = c && tileAt(i); if (t) { t.blocked = 0; if (from.includes(i)) t.selected = 1; else if ('port' in E.pickPort(g, gr, from[0], i)) t.selected = glow; else t.alpha = 0.4; } });
      const end = m && portAt(m) === RESULT ? borderPort(size, RESULT, 0.12) : m;
      if (end) for (const f of from) wires.push(...segments([outPoint(gr, f), end], '#e8f2ff', margin, { flow: 1, width: 0.022 }));
    }
    if ((d?.kind === 'item' || d?.kind === 'loose') && d.moved) {
      const q = d.loose?.res ?? g.rt[d.cell]?.queue[d.index];
      if (q) {
        items.push({ res: q, tile: item(q, d.now.x + margin, d.now.y + margin, 0.36) });
        g.main.cells.forEach((c, i) => { const t = c && acceptsItem(g, i, q) ? tileAt(i) : null; if (t) t.selected = glow; });
      }
    }
    r.draw({ size, margin, time: now / 1000, grid: true, hover: hover >= 0 ? { x: hx, y: hy } : null, tiles: [...tiles, ...extra], wires, items: items.map((x) => x.tile) });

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
      if (c.kind === 'warp') { text(String(c.design!.tier), x + 0.5, y + 0.5, 0.21, '#f2f8ff'); if (o) badge(SYMBOL[o], x + 0.78, y + 0.22, 0.105, RES_COLOR[o]); }
      if (main && c.kind === 'manual_assembler' && g.rt[i]!.queue.length > SHOWN) badge(`${g.rt[i]!.queue.length} / ${g.stats.output_queue}`, x + 0.5, y + 0.86, 0.12, '#dbe9ff');
      if (main && c.kind === 'manual_storage') badge(`${Math.floor(storeTotal(g.rt[i]!))} / ${BASIC_STORAGE_CAP}`, x + 0.5, y + 0.83, 0.12, '#dbe9ff');
      if (c.kind === 'assembler' && c.recipe) badge(SYMBOL[c.recipe], x + 0.78, y + 0.22, 0.12, RES_COLOR[c.recipe]);
      if (c.kind === 'void_out' && c.res) badge(SYMBOL[c.res], x + 0.78, y + 0.22, 0.12, RES_COLOR[c.res]);
      if (c.kind === 'storage' && o) badge(SYMBOL[o], x + 0.78, y + 0.22, 0.12, RES_COLOR[o]);
      if (c.kind === 'star' && main) badge(`${starPercent(g.rt[i]!.star).toFixed(1)}%`, x + 0.5, y + 0.83, 0.12, '#ffd98a');
    });
    if (main && on) for (const i of guide(store)?.cells ?? []) {
      const k = (now / 1400) % 1, o = 0.04 + 0.16 * k;
      ctx.strokeStyle = `rgba(190,220,255,${(1 - k) * 0.95})`; ctx.lineWidth = 0.035;
      ctx.beginPath(); ctx.roundRect((i % size) - o + 0.04, Math.floor(i / size) - o + 0.04, 0.92 + o * 2, 0.92 + o * 2, 0.16); ctx.stroke();
    }
    // 초당 생산량: 자동 장치 칸 아래쪽 테두리에 꼬리표. 칸 크기와 상관없이 같은 픽셀 크기. 내보내지 못하면 빨간 "멈춤"
    gr.cells.forEach((c, i) => {
      if (!c) return;
      const st = res.cells[i], want: Res | null | undefined = c.kind === 'assembler' ? c.recipe : c.kind === 'void_out' ? c.res : c.kind === 'warp' ? st?.out?.res ?? analysisOf(g, c.design!).outRes : GEN_RES[c.kind];
      if (!want || isManual(c.kind)) return;
      // 순수 생성기는 내보내지 못해도 만드는 속도를 그대로 쓴다. 조립기 등은 실제로 내보내는 양
      const k = main ? surgeOf(g, i) : 1, gen = c.kind.startsWith('gen_');
      const rate = gen ? (c.kind === 'gen_electron' ? g.stats.electron_production : g.stats.quark_production) * k : st?.out?.rate ?? 0, stop = !(rate > 1e-12);
      const u = 1 / cell, cx = (i % size) + 0.5, cy = Math.floor(i / size) + 0.965;
      const label = stop ? '멈춤' : `${fmt(rate, store.settings.notation)}/초`, fh = 12 * u;
      ctx.font = '700 100px "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
      const tw = (ctx.measureText(label).width / 100) * fh, dot = 3.5 * u, pad = 7 * u, gap = 5 * u, h = 18 * u;
      const w = pad * 2 + dot * 2 + gap + tw, x0 = cx - w / 2, color = RES_COLOR[want];
      const hot = k > 1 && !stop;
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
    if (d && d.kind === 'area' && d.moved) {
      const list = areaOf(d), x0 = list[0] % size, y0 = Math.floor(list[0] / size), last = list[list.length - 1], bad = store.tool === 'demolish';
      ctx.strokeStyle = bad ? '#ff6b78' : '#cfe3ff'; ctx.fillStyle = bad ? 'rgba(255,70,90,.14)' : 'rgba(140,190,255,.13)'; ctx.lineWidth = 0.025;
      const w = (last % size) - x0 + 1, h = Math.floor(last / size) - y0 + 1;
      ctx.fillRect(x0, y0, w, h); ctx.strokeRect(x0, y0, w, h);
      if (bad) labels.push({ x: x0 + w / 2, y: y0 + h / 2 + 0.14, text: `환불 ${fmt(list.reduce((s, c) => s + E.refundOf(g, p, c), 0), store.settings.notation)}` });
    } else if (on && store.tool === 'demolish' && hover >= 0 && gr.cells[hover]) labels.push({ x: hx + 0.5, y: hy - 0.02, text: `환불 ${fmt(E.refundOf(g, p, hover), store.settings.notation)}` });

    if (!main) {
      for (const id of [supplyId(0), supplyId(1), supplyId(2), RESULT]) {
        const q = borderPort(size, id, 0.42), port = -id - 2, rs = id === RESULT ? res.out?.res ?? null : gr.supply![port];
        const color = rs ? RES_COLOR[rs] : '#5d78a8', ang = id === RESULT || port === 2 ? 0 : port === 0 ? Math.PI / 2 : -Math.PI / 2;
        const hot = on && m && portAt(m) === id;
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(-0.3, -0.21); ctx.lineTo(0.14, -0.21); ctx.lineTo(0.34, 0); ctx.lineTo(0.14, 0.21); ctx.lineTo(-0.3, 0.21); ctx.closePath();
        ctx.fillStyle = hot ? 'rgba(60,100,170,.9)' : 'rgba(12,22,48,.94)'; ctx.strokeStyle = color; ctx.lineWidth = 0.022; ctx.fill(); ctx.stroke(); ctx.restore();
        const chip = rs && chipText(rs);
        if (chip) text(chip, q.x, q.y, 0.19, color);
        else if (rs) { const im = image(resImage(rs)); if (im.complete) ctx.drawImage(im, q.x - 0.19, q.y - 0.19, 0.38, 0.38); } else if (id !== RESULT) text('+', q.x, q.y, 0.26, '#9db8e6');
        const lx = port === 0 || port === 1 ? q.x + 0.5 : q.x, ly = port === 0 || port === 1 ? q.y : q.y - 0.34;
        text(id === RESULT ? '결과' : '공급', lx, ly, 0.15, '#9db8e6', 600);
      }
    } else {
      // 자동 장치는 1초마다 그 1초 동안 낸 에너지(= 초당 에너지)를 띄운다. 손으로 만든 것은 만들 때마다 뜬다
      if (now - energyAt.current >= 1000) {
        energyAt.current = now;
        g.main.cells.forEach((c, i) => {
          const e = c && !isManual(c.kind) ? g.last.cellFx[i]?.energy ?? 0 : 0;
          if (e > 1e-9) store.floats.push({ cell: i, text: `+${fmt(e, store.settings.notation)}`, born: now, color: '#ffd84a' });
        });
      }
      store.floats = store.floats.filter((f) => now - f.born < 900);
      for (const f of store.floats) {
        const t = Math.max(0, (now - f.born) / 900);
        ctx.globalAlpha = 1 - t * t;
        text(f.text, (f.cell % size) + 0.5, Math.floor(f.cell / size) + 0.32 - t * 0.35, 0.24, f.color);
        ctx.globalAlpha = 1;
      }
    }
    for (const l of labels) badge(l.text, l.x, Math.max(-margin + 0.16, l.y), 0.16, l.warn ? '#ff8a94' : '#dbe9ff');
  }

  return (
    <div class="board" style={px({ width: span, height: span })} data-testid={main ? 'board' : 'inner-board'}>
      <canvas ref={glRef} style={px({ width: span, height: span, cursor: store.tool === 'select' && !store.mode ? 'default' : 'crosshair' })}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { if (!drag.current) mouse.current = null; }}
        onPointerCancel={() => { if (drag.current?.loose) drag.current.loose.held = false; drag.current = null; }} onDblClick={dbl} onContextMenu={(e) => e.preventDefault()} />
      <canvas ref={txRef} class="text" style={px({ width: span, height: span })} />
    </div>
  );
}
