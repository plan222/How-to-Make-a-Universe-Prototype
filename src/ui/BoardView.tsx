import { useEffect, useRef } from 'preact/hooks';
import { BASIC_STORAGE_CAP, GEN_RES, stageDim, RES_NAME, SYMBOL, isManual, isManualGen, type Res } from '../core/data';
import { RESULT, anchorOf, dimOf, midCell, hasCel, hasOutput, inPorts, isResult, links, outPorts, portSideOf, outSide, portSide, resultId, supplyId, supplyPort, type Design, type Grid, type Wire } from '../core/design';
import { HEX_R, clickDisk, cornerDir, dimFlat, dimHex, inBoard, boardH, boardW, cubeAdd, cubeSub, dimH, flowerR, fromCube, toCube, toView, fromView, viewCell, viewCenter } from '../core/hex';
import { mainProduct } from '../core/analysis';
import { CELESTIALS, celNeed } from '../core/celestial';
import { drawCel } from './celIcons';
import * as E from '../core/edit';
import { acceptsItem, analysisOf, growOffset, celSplitLinks, analysisAt, cometMult, pressCells, pressZone, surgeMultAt, surgeWhole, dragItem, dropLoose, envOf, pending, storeTotal, type Loose } from '../core/game';
import { fmt, fmtPct } from '../core/format';
import { EXPAND_SHOW, store } from '../app/store';
import { RES_COLOR, chipText, deviceLook } from '../render/colors';
import { portsOf, resImage } from '../render/icons';
import { Renderer, type Seg, type Tile } from '../render/renderer';
import { borderPort, buildItems, flowItems, buildTiles, buildWires, fillLevel, ghostTile, ghostWire, item, SHOWN, queuePos, stockKinds, stockPos, outPoint, route, sidePoint, viewRoute, wireKey, type Pt } from './scene';
import { guide } from './guide';
import { px } from './px';

/** 장치의 포트 하나 (화면 좌표) */
interface Port { cell: number; io: 'in' | 'out'; n: number; side: number; at: Pt }
interface Drag {
  kind: 'item' | 'loose' | 'move' | 'area' | 'fill' | 'wire';
  /** 선 끌기: 잡은 포트. 입력에서 끌면 거꾸로 (받는 쪽부터) 잇는다 */
  port?: Port;
  loose?: Loose;
  from: Pt; now: Pt; moved: boolean;
  cell: number; index: number; done: Set<number>; warned: boolean;
  /** 이번 끌기에서 놓은 수 */
  placed?: number;
  /** 여럿을 고른 채 그중 하나를 끌면 함께 옮긴다 */
  group?: number[];
  /** 떠 있는 쿼크가 있는 동안은 영역 선택을 하지 않는다. 놓친 끌기가 조립기를 고르지 않게 */
  noArea?: boolean;
  /** 누르기 시작한 때 (ms). 구역을 3초 꾹 누르면 칸 전체 가속 */
  t0?: number;
  /** 꾹 누르기로 칸 전체 가속을 걸었다: 놓아도 구역에 들어가지 않는다 */
  held?: boolean;
}
/** 칸 전체 가속: 구역을 이만큼 꾹 누른다 (ms) */
const HOLD_MS = 3000;
/** 판이 드러나는 시간 (ms) */
const REVEAL_MS = 1500;
/** 포트 원의 반지름: 마우스를 올린 장치 · 선을 끄는 동안 (UI U5.2) */
const PORT_R = 0.1, PORT_R_DRAG = 0.12;
/** 육각 경로 (화면 좌표). r 은 평평한 변까지 거리 */
function hexPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const k = r / Math.cos(Math.PI / 6);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * k, y + Math.sin(a) * k); }
  ctx.closePath();
}
const images = new Map<string, HTMLImageElement>();
function image(url: string) {
  let i = images.get(url);
  if (!i) { i = new Image(); i.src = url; images.set(url, i); }
  return i;
}

/** 지금 보는 단의 판 하나. 판 전체(main)면 장치마다 살아 있는 상태가 있고, 구역 안이면 테두리에 공급 · 결과 포트가 있다 */
export function BoardView({ cell, margin, onSupply }: { cell: number; margin: number; onSupply?: (port: number) => void }) {
  const glRef = useRef<HTMLCanvasElement>(null), txRef = useRef<HTMLCanvasElement>(null), boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null), mouse = useRef<Pt | null>(null), pulse = useRef<{ cells: number[]; at: number } | null>(null), energyAt = useRef(0), wheelAt = useRef(0);
  const main = !store.view.length;
  const place = () => store.place;
  const active = () => !store.screen && !store.dialog && !store.locked;
  const grid = (): Grid => E.gridAt(store.game, place());
  /** 판 크기: size 는 가로, high 는 세로 칸 수 */
  const dm = dimOf(grid()), size = grid().size, high = dimH(dm), span = (size + margin * 2) * cell, spanH = (high + margin * 2) * cell, dkey = `${size}x${high}`;
  /** 테두리 포트 화살표는 칸 크기와 상관없이 같은 픽셀 크기 (10 × 10 의 칸 약 90px 기준) */
  const pk = Math.min(1, 90 / cell);

  const pos = (e: PointerEvent | MouseEvent): Pt => { const r = glRef.current!.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * (size + margin * 2) - margin, y: ((e.clientY - r.top) / r.height) * (high + margin * 2) - margin }; };
  /** 칸 가운데 · 칸을 감싼 1 × 1 상자의 왼쪽 위 (화면 좌표) */
  const vc = (i: number) => viewCenter(dm, i);
  const box = (i: number) => { const c = vc(i); return { x: c.x - 0.5, y: c.y - 0.5 }; };
  /** 누른 칸. 큰 천체 조립기가 덮은 칸이면 그 조립기 칸 */
  const rawAt = (p: Pt) => viewCell(dm, p);
  const cellAt = (p: Pt) => { const i = rawAt(p); return i >= 0 ? anchorOf(grid(), i) : -1; };
  const BORDER = [supplyId(0), supplyId(1), supplyId(2), resultId(0), resultId(1), resultId(2)];
  const portAt = (p: Pt): number | null => {
    if (main) return null;
    for (const id of BORDER) { const q = borderPort(dm, id, 0.42 * pk); if (Math.hypot(p.x - q.x, p.y - q.y) < 0.4 * pk) return id; }
    return null;
  };
  /** 끌어 그린 사각형 안에 가운데가 든 칸들 */
  const areaOf = (d: Drag) => {
    const x0 = Math.min(d.from.x, d.now.x), x1 = Math.max(d.from.x, d.now.x), y0 = Math.min(d.from.y, d.now.y), y1 = Math.max(d.from.y, d.now.y);
    const out: number[] = [];
    for (let i = 0; i < grid().cells.length; i++) { const c = vc(i); if (inBoard(dm, i) && c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1) out.push(i); }
    if (!out.length) { const i = rawAt(d.now); if (i >= 0) out.push(i); }
    return out;
  };
  /** 장치의 포트들: 입력 · 출력 (안 쓰는 변은 없다). 판 테두리 포트(음수)는 그 자리 하나 */
  const portsOfCell = (i: number): Port[] => {
    if (i < 0) return [{ cell: i, io: isResult(i) ? 'in' : 'out', n: 0, side: 0, at: borderPort(dm, i, 0.42 * pk) }];
    const d = grid().cells[i];
    if (!d || (d.kind === 'zone' && !d.design!.cells.some((x) => x))) return [];
    const r = 0.36;
    return [
      ...inPorts(d).map((n): Port => ({ cell: i, io: 'in', n, side: portSide(d, n), at: sidePoint(grid(), i, portSide(d, n), r) })),
      ...outPorts(d).map((n): Port => ({ cell: i, io: 'out', n, side: outSide(d, n), at: sidePoint(grid(), i, outSide(d, n), r) })),
    ];
  };
  /** p 에 가장 가까운 포트 (반지름 안). cells 가 없으면 모든 장치 */
  const portHit = (p: Pt, cells: number[], rad: number): Port | null => {
    let best: Port | null = null, near = rad;
    for (const i of cells) for (const q of portsOfCell(i)) { const d = Math.hypot(p.x - q.at.x, p.y - q.at.y); if (d < near) { near = d; best = q; } }
    return best;
  };
  /** 포트가 열린 장치: 우클릭한 장치가 골라져 있는 동안 (UI U5.2) */
  const openPorts = () => (store.sel.includes(store.portCell) && grid().cells[store.portCell] ? [store.portCell] : []);
  const allCells = () => [...grid().cells.keys()].filter((i) => grid().cells[i]).concat(main ? [] : BORDER);
  const itemAt = (p: Pt) => {
    const i = cellAt(p), d = i >= 0 ? grid().cells[i] : null;
    if (!main || !d || !isManual(d.kind) || isManualGen(d.kind)) return null;
    let best = -1, near = 0.13;
    const all = store.game.rt[i]!.queue;
    const o = box(i);
    all.forEach((_, k) => { if (d.kind === 'manual_assembler' && k >= SHOWN) return; const q = queuePos(d.kind, k, all.length), r = Math.hypot(p.x - o.x - q.x, p.y - o.y - q.y); if (r < near) { near = r; best = k; } });
    return best >= 0 ? { cell: i, index: best } : null;
  };
  /** 수동 생성기는 왼쪽으로 누르면 만들고, 메뉴는 오른쪽으로 누를 때만 뜬다 */
  const isGen = (i: number) => store.isManualGen(i);
  /** 핵자 조립기는 끌어도 옮겨진다 */
  const isAsm = (i: number) => main && i >= 0 && grid().cells[i]?.kind === 'manual_assembler';
  /** 클릭 범위(클릭 범위 강화): 본판에서 누르면 함께 눌리는 칸들. 1 칸 → 둘레 6칸까지 7칸 → 두 겹 19칸 */
  const areaCells = (i: number): number[] => clickDisk(dm, i, store.zoneLevel ? 0 : store.game.stats.click_range - 1);
  /** 손으로 누른 범위: 범위가 1칸보다 크면 누른 순간 잠깐 보인다 */
  const hit = (i: number) => {
    const cells = areaCells(i);
    if (cells.length > 1) pulse.current = { cells, at: performance.now() };
    // 구역 안에서는 그 구역 한 벌의 자동 장치에 클릭 가속 (B121)
    if (!main) { pressZone(store.game, store.view, cells); return new Set<number>(); }
    return pressCells(store.game, cells);
  };
  /** 장치 · 빈 칸 좌클릭: 고르지 않고 범위 안 장치에 빨리 만들기 · 클릭 가속만 한다 (빈 칸이면 둘레만). 메뉴는 우클릭 */
  const press = (i: number) => { store.sel = []; if (grid().cells[i]?.kind === 'celestial') { store.openCel(); return; } hit(i); };
  const make = (i: number) => {
    const g = store.game;
    if (!hit(i).has(i) && g.rt[i]!.queue.length >= g.stats.output_queue) {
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
    if (main) for (const l of store.game.loose) { const v = toView(dm, l), d = Math.hypot(p.x - v.x, p.y - v.y); if (d < near) { near = d; best = l; } }
    return best;
  };
  /** 장치 몸체 위인가 (틈이 아니라) */
  const onBody = (p: Pt) => { const i = cellAt(p); if (i < 0 || !grid().cells[i]) return false; const c = vc(i), R = flowerR(grid().cells[i]!.span); return Math.hypot(p.x - c.x, p.y - c.y) < 0.4 + R * 0.95; };
  /** 마우스 아래의 선 (가장 가까운 것) */
  const wireAt = (p: Pt) => {
    let best: ReturnType<typeof links>[number] | null = null, near = 0.09;
    // 보이는 선만: 선 보기를 끄면 고른 장치에 닿은 선만 보인다
    const seen = (l: { from: number; to: number }) => store.showWires || store.sel.includes(l.from) || store.sel.includes(l.to);
    for (const l of links(grid()).filter(seen)) {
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
  /** 겨눈 입력 포트. 포트를 겨눠 놓은 것만 친다. 장치를 아무 데나 겨누면 알맞은 입력을 골라 준다 */
  const nearPort = (p: Pt, i: number) => { const q = portHit(p, [i], PORT_R_DRAG * 1.6); return q?.io === 'in' ? q.n : -1; };
  /** from 칸이 to 칸으로 가면 list 의 칸들이 가는 곳 (육각 세 축 좌표로 더한다) */
  const shifted = (list: number[], from: number, to: number) => { const d = cubeSub(toCube(dm, to), toCube(dm, from)); return list.map((c) => fromCube(dm, cubeAdd(toCube(dm, c), d))); };
  const moveGroup = (list: number[], from: number, to: number) => {
    const f = E.moveMany(store.game, place(), list, from, to);
    if (f) store.fail(f); else store.sel = shifted(list, from, to).filter((c) => c >= 0 && grid().cells[c]);
    return !f;
  };
  /** 선 끌기를 놓았을 때: 출력 → 입력으로 잇는다. 입력에서 끌었으면 놓은 장치의 출력에서 잡은 입력으로 */
  const finishWire = (d: Drag, p: Pt) => {
    const g = store.game, a = d.port!, port = portAt(p), i = cellAt(p);
    if (a.io === 'out') {
      // RESULT 도 -1 이라 칸 없음(-1)과 따로 본다
      const to = port !== null && isResult(port) ? port : i;
      if ((port === null && i < 0) || to === a.cell) return;
      // 여럿을 골라 둔 채로 그중 하나에서 끌면 한꺼번에 잇는다
      const many = store.sel.includes(a.cell) && store.sel.length > 1;
      const from = many ? store.sel.filter((s) => s !== to && grid().cells[s] && hasOutput(grid().cells[s]!)) : [a.cell];
      let err: string | null = null;
      for (const f of from) err = E.connect(g, place(), f, to, to >= 0 ? nearPort(p, to) : -1, f === a.cell && a.cell >= 0 ? a.n : undefined) ?? err;
      if (err) store.toast(err, 'warn');
    } else {
      const from = port !== null && !isResult(port) ? port : i;
      if ((from === i && i < 0) || from === a.cell) return;
      const q = from >= 0 ? portHit(p, [from], PORT_R_DRAG * 1.6) : null;
      const err = E.connect(g, place(), from, a.cell, a.n, q?.io === 'out' ? q.n : undefined);
      if (err) store.toast(err, 'warn');
    }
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
      const p = pos(e), i = cellAt(p), busy = !!store.mode || store.pasting;
      drag.current = null;
      // 선을 우클릭하면 끊긴다 (장치 몸체 위가 아닐 때)
      const w = !busy && !onBody(p) ? wireAt(p) : null;
      if (w) { E.disconnect(store.game, place(), w); store.sel = []; store.notify(); return; }
      // 우클릭한 장치의 포트가 열린다. 다른 곳을 우클릭하면 닫힌다
      if (!busy) {
        // 여럿을 골라 둔 채 그중 하나를 우클릭하면 고른 것은 그대로 두고 그 장치의 포트만 연다 (끌면 한꺼번에 잇는다)
        const has = i >= 0 && !!grid().cells[i];
        if (!(has && store.sel.length > 1 && store.sel.includes(i))) store.sel = has ? [i] : [];
        store.portCell = has ? i : -1;
        store.detail = -1;
      }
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
      } else if (portAt(p) !== null && isResult(portAt(p)!)) store.linkTo(portAt(p)!);
      else if (i >= 0 && grid().cells[i]) store.linkTo(i, nearPort(p, i));
      else store.toast('받을 장치를 누르면 이어진다');
      return;
    }
    if (e.button !== 0) return;
    const p = pos(e), i = cellAt(p);
    mouse.current = p;
    glRef.current!.setPointerCapture(e.pointerId);
    const base: Drag = { kind: 'area', from: p, now: p, moved: false, cell: i, index: -1, done: new Set(), warned: false, t0: performance.now() };
    // 마우스를 올린 장치(또는 판 테두리)의 포트를 잡으면 선을 끈다 (UI U5.2)
    const hold = store.tool === 'select' && !store.pasting && !looseAt(p) && !itemAt(p) ? portHit(p, [...openPorts(), ...(main ? [] : BORDER)], PORT_R * 1.5) : null;
    if (store.pasting && store.clip) {
      const f = E.paste(store.game, place(), store.clip, rawAt(p));
      if (f) store.fail(f);
      store.notify();
    } else if (store.tool === 'place' && store.placing) { drag.current = { ...base, kind: 'fill' }; fill(drag.current, i); }
    else if (hold) drag.current = { ...base, kind: 'wire', cell: hold.cell, port: hold };
    else if (store.tool === 'demolish') drag.current = base;
    else {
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
    if (d.kind === 'loose') { const h = fromView(dm, p); if (!dropLoose(g, d.loose!, h.x, h.y)) store.toast(refused, 'warn'); }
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
    } else if (d.kind === 'wire') {
      if (d.moved) finishWire(d, p);
      // 공급구를 누르기만 하면 받을 자원을 고른다
      else if (d.cell < 0 && !isResult(d.cell)) onSupply?.(supplyPort(d.cell));
      else if (d.cell >= 0 && isGen(d.cell)) make(d.cell);
      else if (d.cell >= 0) press(d.cell);
    } else if (d.kind === 'area' && d.noArea && d.moved) {
      store.sel = [];
    } else if (d.kind === 'area') {
      const region = d.moved;
      const list = region ? areaOf(d) : i >= 0 ? [i] : [];
      const wire = !region && store.tool === 'demolish' && !onBody(p) ? wireAt(p) : null;
      if (wire) E.disconnect(g, place(), wire); // 선을 누르면 그 연결이 끊긴다
      else if (store.tool === 'demolish') store.fail(E.remove(g, place(), list));
      else {
        if (!region && store.tool === 'select' && store.zoneLevel) {
          // 구역을 누르면 한 단 아래로. 항성 조립기는 상세를 연다
          if (d.held) { /* 꾹 눌러 칸 전체 가속을 걸었으면 들어가지 않는다 */ } else if (i >= 0 && grid().cells[i]?.kind === 'celestial') store.openCel(); else if (i >= 0) store.enter(i);
        } else if (!region && store.tool === 'select') { if (i >= 0 && grid().cells[i]?.kind === 'celestial') { store.sel = []; store.openCel(); } else if (i >= 0 && (grid().cells[i] ? !isGen(i) : true)) press(i); else store.sel = []; }
        else store.sel = list.length === 1 && isGen(list[0]) ? [] : list.filter((c) => grid().cells[c]);
      }
    }
    store.notify();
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
  }, [dkey, cell]);

  /** 처음에는 판 없이 핵자 조립기와 떠다니는 쿼크만 — 광활한 우주. 수동 쿼크 생성기를 사면 판이 서서히 드러난다 (UI U4) */
  const reveal = useRef<{ closed: boolean; at: number | null }>({ closed: false, at: null });
  const boardFade = (now: number) => {
    const r = reveal.current, open = !main || store.game.stage > 0 || (store.game.levels.manual_quark_generator ?? 0) > 0;
    if (!open) { r.closed = true; r.at = null; return 0; }
    if (r.at === null) r.at = r.closed ? now : -1e9; // 이미 산 판을 열었으면 바로 다 보인다
    const t = Math.min(1, (now - r.at) / REVEAL_MS);
    return t * t * (3 - 2 * t);
  };
  /** 이을 선의 미리보기 길 (화면 좌표) */
  const preview = (w: Wire): Pt[] => viewRoute(grid(), w);
  function draw(r: Renderer, ctx: CanvasRenderingContext2D, now: number) {
    const g = store.game, gr = grid(), p = place(), on = active();
    if (gr.size !== size || dimH(dimOf(gr)) !== high) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(span * dpr);
    r.resize(W, Math.round(spanH * dpr));
    const res = main ? g.last : analysisAt(g, store.view, gr as Design).grid;
    const m = mouse.current, hover = on && m ? cellAt(m) : -1, d = drag.current;
    const hb = hover >= 0 ? box(hover) : { x: 0, y: 0 }, hx = hb.x, hy = hb.y;
    if (store.hoverCell !== hover) store.hoverCell = hover;
    const sel = new Set(store.sel);
    const tiles = buildTiles(g, gr, res, main, margin, sel, store.view);
    const focus = new Set(sel);
    if (hover >= 0 && gr.cells[hover]) focus.add(hover);
    // 선은 늘 보인다. 칸 사이 틈을 따라 장치 밑에 그린다 (PRD 5.4). 몸체 밖에서 마우스를 올린 선은 밝힌다
    const hotPipe = on && m && !d && !onBody(m) && store.showWires ? wireAt(m) : null;
    // 끝이 장치 몸체로 꽂혀 들어가 보이게 장치 위에 그린다
    const pipes: Seg[] = [];
    // 섞여 흐르는 선은 지금 타고 가는 낱개의 색, 천체 목표 줄이 끊으라는 선은 빛난다
    const flying = new Map<string, Res>();
    if (main) for (const f of g.flights) flying.set(wireKey(f), f.res);
    const split = main ? new Set(celSplitLinks(g).map(wireKey)) : new Set<string>();
    const wires: Seg[] = buildWires(gr, res.links, margin, store.showWires || d?.kind === 'wire', focus, hotPipe, { flying, warn: (l) => split.has(wireKey(l)), pulse: 0.5 + 0.5 * Math.sin(now / 220) });
    const items = [
      ...flowItems(gr, res.links, margin, now / 1000, store.showWires || d?.kind === 'wire', focus),
      ...(main ? buildItems(g, margin, d?.kind === 'item' && d.moved ? { cell: d.cell, index: d.index } : null) : []),
    ];
    const extra: Tile[] = [];
    const labels: { x: number; y: number; text: string; warn?: boolean }[] = [];
    if (hotPipe && m && !d) {
      // 관에 마우스를 올리면 흐르는 양
      const l = res.links.find((x) => x.from === hotPipe.from && x.to === hotPipe.to && x.port === hotPipe.port && (x.out ?? -1) === (hotPipe.out ?? -1));
      labels.push({ x: m.x, y: m.y - 0.45, text: `${l?.res && l.flow > 0 ? `${RES_NAME[l.res]} ${fmt(l.flow, store.settings.notation)}/초` : l?.bad ? '흐르지 않는다' : '흐르는 것 없음'} · 우클릭으로 끊기`, warn: !l || !!l.bad });
    }
    const spots: number[] = [];

    if (on && hover >= 0 && store.mode?.kind === 'zone') {
      // 구역 복사의 그림자와 값 (빈 칸은 가격 합, 찬 칸은 차액)
      const src = E.copySource(store.mode.src), cost = E.zoneCost(g, p, hover, src), ok = !E.fitFail(g, p, src) && !hasCel(gr.cells[hover]);
      const look = deviceLook(src, analysisOf(g, src.design!).outRes);
      extra.push({ ...ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, look, portsOf(src), false, ok && cost <= g.energy), kind: 3, fill: fillLevel(src.design!, g.stats.device_limit) });
      labels.push({ x: hx + 0.5, y: hy - 0.06, text: cost > 0 ? `비용 ${fmt(cost, store.settings.notation)}` : cost < 0 ? `환불 ${fmt(-cost, store.settings.notation)}` : '무료', warn: cost > g.energy });
    } else if (on && hover >= 0 && store.pasting && store.clip) {
      const at = E.clipCells(store.clip, dm, hover);
      store.clip.cells.forEach((c, k) => {
        const ok = at[k] >= 0 && !gr.cells[at[k]] && !E.fitFail(g, p, c.d) && !E.clipOver(g, p, store.clip!);
        if (at[k] >= 0) extra.push(ghostTile(vc(at[k]).x + margin, vc(at[k]).y + margin, deviceLook(c.d, null), portsOf(c.d), isManual(c.d.kind), ok));
      });
      const cost = E.clipCost(g, p, store.clip), over = E.clipOver(g, p, store.clip);
      // 한도를 넘으면 넘는 장치 수를 그림자 위에 쓴다 (PRD 4.1)
      labels.push({ x: hx + store.clip.w / 2, y: hy - 0.12, text: over ? `장치 한도 ${over}대 초과` : cost ? `비용 ${fmt(cost, store.settings.notation)}` : '무료', warn: over > 0 || cost > g.energy });
    } else if (on && store.tool === 'place' && store.placing?.kind === 'celestial') {
      // 천체 설계도: 놓을 수 있는 빈자리를 점선으로, 마우스 자리에 크기만큼 그림자 (UI 11.3)
      const d = store.placing, k = flowerR(d.span) * 2 + 1, fit = !E.fitFail(g, p, d);
      // 서로 겹치지 않는 빈자리만 점선으로 (왼쪽 위부터)
      const taken = new Set<number>();
      if (fit) for (let i = 0; i < gr.cells.length; i++) {
        const at = E.roomFor(gr, i, d) ? E.footprint(gr, i, d) : null;
        if (at && at.every((c) => !taken.has(c))) { spots.push(i); at.forEach((c) => taken.add(c)); }
      }
      if (hover >= 0) {
        const raw = m ? rawAt(m) : hover, c = vc(Math.max(0, raw));
        extra.push({ ...ghostTile(c.x + margin, c.y + margin, deviceLook(d, null), portsOf(d), false, fit && E.roomFor(gr, raw, d)), scale: k });
        labels.push({ x: c.x, y: c.y - k / 2 - 0.06, text: '무료' });
      }
    } else if (on && hover >= 0 && store.tool === 'place' && store.placing && !gr.cells[hover]) {
      const cost = E.placeCost(g, p, store.placing);
      extra.push(ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, deviceLook(store.placing, null), portsOf(store.placing), isManual(store.placing.kind), cost <= g.energy && store.usable(store.placing)));
      labels.push({ x: hx + 0.5, y: hy - 0.06, text: cost ? `비용 ${fmt(cost, store.settings.notation)}` : '무료', warn: cost > g.energy });
    }
    // 포트: 평소에는 숨기고, 마우스를 올린 장치만 크게. 선을 끄는 동안은 모든 장치의 포트가 크게 보인다 (UI U5.2)
    const portDots: { q: Port; r: number; hot: boolean; dim: boolean }[] = [];
    const wiring = d?.kind === 'wire' && d.moved ? d.port! : null;
    if (on && wiring && m) {
      const want = wiring.io === 'out' ? 'in' : 'out';
      const target = portHit(m, allCells().filter((c) => c !== wiring.cell), PORT_R_DRAG * 1.6);
      for (const c of allCells()) for (const q of portsOfCell(c)) {
        if (c === wiring.cell && q.n !== wiring.n) continue;
        const hot = (c === wiring.cell && q.io === wiring.io) || (!!target && target.cell === c && target.n === q.n && target.io === q.io);
        portDots.push({ q, r: PORT_R_DRAG, hot, dim: q.io !== want && c !== wiring.cell });
      }
      // 미리보기: 받을 곳 위면 틈을 따라가는 길, 아니면 곧은 선
      const port = portAt(m), over = port !== null ? port : hover, none = port === null && hover < 0;
      const [from, to] = wiring.io === 'out' ? [wiring.cell, over] : [over, wiring.cell];
      const plan = !none && over !== wiring.cell && (from >= 0 || !isResult(from)) ? E.planWire(g, p, from, to, wiring.io === 'in' ? wiring.n : to >= 0 ? nearPort(m, to) : -1, wiring.io === 'out' && wiring.cell >= 0 ? wiring.n : target?.io === 'out' ? target.n : undefined) : null;
      if (plan && typeof plan !== 'string') wires.push(...ghostWire(preview(plan), true, margin));
      else {
        if (typeof plan === 'string') labels.push({ x: m.x, y: m.y - 0.35, text: plan, warn: true });
        wires.push(...ghostWire([wiring.at, m], typeof plan !== 'string', margin));
      }
    } else if (on && !d && m && store.tool === 'select' && !store.mode && !store.pasting) {
      const open = openPorts(), hit = portHit(m, [...open, ...(main ? [] : BORDER)], PORT_R * 1.5);
      for (const c of open) for (const q of portsOfCell(c)) portDots.push({ q, r: PORT_R, hot: !!hit && hit.cell === c && hit.n === q.n && hit.io === q.io, dim: false });
      if (hit) labels.push({ x: hit.at.x, y: hit.at.y - 0.22, text: hit.io === 'out' ? '끌어서 입력에 잇기' : '끌어서 출력에 잇기' });
    }
    const group = store.mode?.kind === 'move' ? store.mode.cells : d?.kind === 'move' && d.moved ? d.group : undefined;
    const ghost = store.mode?.kind === 'move' ? store.mode.cell : d?.kind === 'move' && d.moved ? d.cell : -1;
    if (on && group && ghost >= 0 && hover >= 0 && hover !== ghost) {
      // 함께 옮길 장치들의 그림자. 하나라도 못 놓으면 모두 붉다
      const set = new Set(group), to = shifted(group, ghost, hover);
      const ok = to.every((t) => t >= 0 && (!gr.cells[t] || set.has(t)));
      group.forEach((c0, k) => { const c = gr.cells[c0], t = to[k]; if (c && t >= 0) extra.push(ghostTile(vc(t).x + margin, vc(t).y + margin, deviceLook(c, null), portsOf(c), isManual(c.kind), ok)); });
    } else if (on && ghost >= 0 && hover >= 0 && gr.cells[ghost] && hover !== ghost) {
      const c = gr.cells[ghost]!;
      extra.push(ghostTile(hx + 0.5 + margin, hy + 0.5 + margin, deviceLook(c, null), portsOf(c), isManual(c.kind), !gr.cells[hover]));
    }
    const tileAt = (i: number) => { const c = vc(i); return tiles.find((x) => Math.abs(x.x - margin - c.x) < 1e-6 && Math.abs(x.y - margin - c.y) < 1e-6); };
    const glow = 0.5 + 0.5 * Math.sin(now / 160) ** 2;
    if (main && store.flash && now < store.flash.until) { const t = tileAt(store.flash.cell); if (t) t.selected = glow; }
    if (on && store.mode?.kind === 'link') {
      const from = store.mode.from;
      // 이을 수 있는 장치를 밝히고, 나머지는 흐리게
      gr.cells.forEach((c, i) => { const t = c && tileAt(i); if (t) { t.blocked = 0; if (from.includes(i)) t.selected = 1; else if ('port' in E.pickPort(g, gr, from[0], i)) t.selected = glow; else t.alpha = 0.4; } });
      const bp = m ? portAt(m) : null, rp = bp !== null && isResult(bp) ? bp : null;
      const end = m && rp !== null ? borderPort(dm, rp) : m, to = rp ?? hover;
      if (end && (to >= 0 || rp !== null) && !from.includes(to)) {
        for (const f of from) { const plan = E.planWire(g, p, f, to, to >= 0 && m ? nearPort(m, to) : -1); if (typeof plan !== 'string') wires.push(...ghostWire(preview(plan), true, margin)); }
      } else if (end) for (const f of from) wires.push(...ghostWire([outPoint(gr, f), end], true, margin));
    }
    if ((d?.kind === 'item' || d?.kind === 'loose') && d.moved) {
      const q = d.loose?.res ?? g.rt[d.cell]?.queue[d.index];
      if (q) {
        items.push({ res: q, tile: item(q, d.now.x + margin, d.now.y + margin, 0.36) });
        g.main.cells.forEach((c, i) => { const t = c && acceptsItem(g, i, q) ? tileAt(i) : null; if (t) t.selected = glow; });
      }
    }
    r.draw({ size, h: high, hex: dimHex(dm), flat: dimFlat(dm), margin, time: now / 1000, grid: true, gridFade: boardFade(now), zone: store.zoneLevel, hover: hover >= 0 ? { x: hover % size, y: Math.floor(hover / size) } : null, tiles: [...tiles, ...extra], wires, pipes, items: items.map((x) => x.tile) });

    // 글자는 위에 겹친 2D 캔버스에 쓴다
    const cv = ctx.canvas;
    const WH = Math.round(spanH * dpr);
    if (cv.width !== W || cv.height !== WH) { cv.width = W; cv.height = WH; }
    const k = cell * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, WH);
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
      const { x, y } = box(i), o = res.cells[i]?.out?.res;
      if (main && c.kind === 'manual_assembler' && g.rt[i]!.queue.length > SHOWN) badge(`${g.rt[i]!.queue.length} / ${g.stats.output_queue}`, x + 0.5, y + 0.86, 0.12, '#dbe9ff');
      if (main && c.kind === 'manual_storage') badge(`${Math.floor(storeTotal(g.rt[i]!))} / ${BASIC_STORAGE_CAP}`, x + 0.5, y + 0.83, 0.12, '#dbe9ff');
      if (c.kind === 'assembler' && c.recipe) badge(SYMBOL[c.recipe], x + 0.78, y + 0.22, 0.12, RES_COLOR[c.recipe]);
      if (c.kind === 'void_out' && c.res) badge(SYMBOL[c.res], x + 0.78, y + 0.22, 0.12, RES_COLOR[c.res]);
      if (c.kind === 'storage' && o) badge(SYMBOL[o], x + 0.78, y + 0.22, 0.12, RES_COLOR[o]);
      if (c.kind === 'celestial') { const k = flowerR(c.span) * 2 + 1; celTile(x + 0.5 - k / 2, y + 0.5 - k / 2, k); }
      // 천체 조립기가 든 구역은 썸네일 모서리에 작은 천체 (UI U5.6)
      else if (c.kind === 'zone' && hasCel(c) && store.game.cel.k < CELESTIALS.length) drawCel(ctx, store.game.cel.k, x + 0.17, y + 0.17, 0.2, undefined, 1.6);
    });
    // 설계도를 놓을 수 있는 빈자리
    if (spots.length) {
      const k = flowerR(store.placing?.span) * 2 + 1;
      ctx.setLineDash([0.08, 0.07]); ctx.strokeStyle = 'rgba(190,215,255,.75)'; ctx.lineWidth = 0.025;
      for (const i of spots) { hexPath(ctx, vc(i).x, vc(i).y, k / 2 - 0.08); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    if (main && on) for (const i of guide(store)?.cells ?? []) {
      const k = (now / 1400) % 1, o = 0.04 + 0.16 * k;
      ctx.strokeStyle = `rgba(190,220,255,${(1 - k) * 0.95})`; ctx.lineWidth = 0.035;
      hexPath(ctx, vc(i).x, vc(i).y, 0.46 + o); ctx.stroke();
    }
    // 클릭 범위: 누른 순간 함께 눌린 칸을 노란 테두리로 0.35초 동안 보이고 흐려진다 (마우스를 올리기만 하면 보이지 않는다)
    const pl = pulse.current, pk2 = pl ? (now - pl.at) / 350 : 1;
    if (pl && pk2 < 1) {
      ctx.strokeStyle = `rgba(255,200,97,${0.85 * (1 - pk2)})`; ctx.lineWidth = 0.035;
      for (const i of pl.cells) { hexPath(ctx, vc(i).x, vc(i).y, 0.47); ctx.stroke(); }
    } else if (pl) pulse.current = null;
    // 칸 전체 가속 (B121): 구역 화면에서 구역을 꾹 누르는 동안 노란 호가 차오르고, 3초가 되면 그 구역 전체가 가속된다
    if (d && d.kind === 'area' && !d.moved && !d.held && d.t0 !== undefined && store.zoneLevel && store.tool === 'select' && d.cell >= 0 && gr.cells[d.cell]?.kind === 'zone' && g.stats.zone_surge > 0) {
      const f = (now - d.t0) / HOLD_MS;
      if (f >= 1) d.held = surgeWhole(g, store.view, d.cell);
      else if (f > 0.08) {
        const c = vc(d.cell);
        ctx.strokeStyle = 'rgba(255,200,97,.9)'; ctx.lineWidth = 0.06; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(c.x, c.y, 0.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f); ctx.stroke(); ctx.lineCap = 'butt';
      }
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
      const comet = cometMult(g), k = surgeMultAt(g, store.view, i), gen = c.kind.startsWith('gen_');
      const rate = gen ? (c.kind === 'gen_electron' ? g.stats.electron_production : g.stats.quark_production) * k * comet : made ? res.cellFx[i]?.made[made] ?? 0 : st?.out?.rate ?? 0;
      if (made && !(rate > 1e-12)) return;
      const stop = !(rate > 1e-12);
      // 생산량 보기(P)를 끄면 고른 · 마우스를 올린 장치와 멈춘 장치만 꼬리표를 단다
      if (!store.showRates && !stop && !sel.has(i) && hover !== i) return;
      const u = 1 / cell, cx = vc(i).x, cy = vc(i).y + 0.43;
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
      const u = 1 / cell, cx = vc(i).x, cy = vc(i).y - 0.43;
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
      stockKinds(g.rt[i]!.stock).forEach(([, n], k) => { const q = stockPos(k), o = box(i); text(String(n), o.x + q.x + 0.085, o.y + q.y, 0.1, '#e8f2ff'); });
    });
    for (const it of items) { const s = chipText(it.res); if (s) text(s, it.tile.x - margin, it.tile.y - margin, it.tile.scale * 0.42, '#fff'); }
    if (d && d.kind === 'area' && d.moved && !d.noArea) {
      const list = areaOf(d), bad = store.tool === 'demolish';
      const x0 = Math.min(d.from.x, d.now.x), y0 = Math.min(d.from.y, d.now.y), w = Math.abs(d.now.x - d.from.x), h = Math.abs(d.now.y - d.from.y);
      ctx.strokeStyle = bad ? '#ff6b78' : '#cfe3ff'; ctx.fillStyle = bad ? 'rgba(255,70,90,.14)' : 'rgba(140,190,255,.13)'; ctx.lineWidth = 0.025;
      ctx.fillRect(x0, y0, w, h); ctx.strokeRect(x0, y0, w, h);
      for (const c of list) if (gr.cells[c]) { hexPath(ctx, vc(c).x, vc(c).y, 0.44); ctx.stroke(); }
      if (bad) labels.push({ x: x0 + w / 2, y: y0 + h / 2 + 0.14, text: `환불 ${fmt(list.reduce((s, c) => s + E.refundOf(g, p, c), 0), store.settings.notation)}` });
    } else if (on && store.tool === 'demolish' && hover >= 0 && gr.cells[hover]) labels.push({ x: hx + 0.5, y: hy - 0.02, text: `환불 ${fmt(E.refundOf(g, p, hover), store.settings.notation)}` });

    if (!main) {
      for (const id of BORDER) {
        const out = isResult(id), q = borderPort(dm, id, 0.42 * pk), port = out ? -1 : supplyPort(id), rs = out ? res.outs[[RESULT, -5, -6].indexOf(id)]?.res ?? null : gr.supply![port];
        // 화살표는 판 안쪽으로 (공급) · 바깥으로 (결과)
        const side = portSideOf(id), dir = (60 * side) * Math.PI / 180, color = rs ? RES_COLOR[rs] : '#5d78a8', ang = out ? dir : dir + Math.PI;
        const hot = on && m && portAt(m) === id;
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(ang); ctx.scale(pk, pk);
        ctx.beginPath(); ctx.moveTo(-0.3, -0.21); ctx.lineTo(0.14, -0.21); ctx.lineTo(0.34, 0); ctx.lineTo(0.14, 0.21); ctx.lineTo(-0.3, 0.21); ctx.closePath();
        ctx.fillStyle = hot ? 'rgba(60,100,170,.9)' : 'rgba(12,22,48,.94)'; ctx.strokeStyle = color; ctx.lineWidth = 0.022; ctx.fill(); ctx.stroke(); ctx.restore();
        const chip = rs && chipText(rs);
        if (chip) text(chip, q.x, q.y, 0.19 * pk, color);
        else if (rs) { const im = image(resImage(rs)); if (im.complete) ctx.drawImage(im, q.x - 0.19 * pk, q.y - 0.19 * pk, 0.38 * pk, 0.38 * pk); } else if (!out) text('+', q.x, q.y, 0.26 * pk, '#9db8e6');
        text(out ? '결과' : '공급', q.x + Math.cos(dir) * 0.42 * pk, q.y + Math.sin(dir) * 0.42 * pk, 0.15 * pk, '#9db8e6', 600);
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
        else text(f.text, vc(f.cell).x, box(f.cell).y + (f.above ? -0.16 - 18 / cell : 0.32) - t * 0.35, Math.min(0.24, 22 / cell), f.color);
        ctx.globalAlpha = 1;
      }
    }
    // 포트 원: 입력은 속이 빈 고리와 안쪽 화살표, 출력은 속이 찬 원과 바깥쪽 화살표
    for (const { q, r: rad, hot, dim } of portDots) {
      const R = rad * (hot ? 1.25 : 1), a = (60 * q.side) * Math.PI / 180;
      ctx.globalAlpha = dim ? 0.35 : 1;
      ctx.beginPath(); ctx.arc(q.at.x, q.at.y, R, 0, Math.PI * 2);
      ctx.fillStyle = q.io === 'out' ? (hot ? '#ffffff' : '#9fd0ff') : 'rgba(6,12,28,.92)'; ctx.fill();
      ctx.lineWidth = R * 0.28; ctx.strokeStyle = q.io === 'out' ? '#ffffff' : hot ? '#ffffff' : '#9fd0ff'; ctx.stroke();
      const dir = q.io === 'out' ? a : a + Math.PI, t = R * 0.55;
      ctx.beginPath(); ctx.moveTo(q.at.x + Math.cos(dir) * t, q.at.y + Math.sin(dir) * t);
      ctx.lineTo(q.at.x + Math.cos(dir + 2.4) * t, q.at.y + Math.sin(dir + 2.4) * t); ctx.lineTo(q.at.x + Math.cos(dir - 2.4) * t, q.at.y + Math.sin(dir - 2.4) * t); ctx.closePath();
      ctx.fillStyle = q.io === 'out' ? '#0a1630' : '#9fd0ff'; ctx.fill();
      ctx.globalAlpha = 1;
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
    // 옛 판이 차지한 자리 (화면 좌표): 판 넓히기 · 공간 확장 1 은 옛 판 전체, 2 부터는 가운데 한 칸
    const grows = s <= 1, old = grows ? stageDim(0, s === 1) : 1, o = growOffset(old, dm);
    const a0 = vc(grows ? o.y * size + o.x : midCell(dm)), r = grows ? { x: a0.x - HEX_R, y: a0.y - 0.5, w: boardW(old), h: boardH(old) } : { x: a0.x - 0.5, y: a0.y - 0.5, w: 1, h: 1 };
    const hold = grows ? 0 : 800, run = 1000;
    const e = Math.min(1, Math.max(0, (t - hold) / run)), ease = 1 - (1 - e) ** 3;
    const k = Math.min(size / r.w, high / r.h) ** (1 - ease), M = margin * cell, offX = M - k * (M + r.x * cell), offY = M - k * (M + r.y * cell);
    box.style.transformOrigin = '0 0';
    box.style.transform = `translate(${offX}px, ${offY}px) scale(${k})`;
    if (grows) return;
    // 테두리 (0 ~ 0.4초) → 포트 (0.4 ~ 0.8초)
    // 옛 판 자리(가운데 칸)를 칸과 같은 육각 테두리로 감싸고, 포트는 구역처럼 여섯 꼭짓점에 돋는다
    const a = Math.min(1, t / 400), b = Math.min(1, Math.max(0, (t - 400) / 400)), R = HEX_R + 0.04;
    ctx.strokeStyle = `rgba(150,200,255,${0.9 * a})`; ctx.lineWidth = 0.03 / k * size / 3;
    ctx.beginPath();
    for (let j = 0; j < 6; j++) { const d = cornerDir(j); ctx[j ? 'lineTo' : 'moveTo'](a0.x + d.x * R, a0.y + d.y * R); }
    ctx.closePath(); ctx.stroke();
    if (b > 0) {
      ctx.fillStyle = `rgba(150,200,255,${b})`;
      // 공급구(왼쪽 셋)는 안쪽, 결과구(오른쪽 셋)는 바깥쪽을 가리킨다
      const tri = (cx: number, cy: number, dx: number, dy: number) => { const z = 0.08 * b; ctx.beginPath(); ctx.moveTo(cx + dx * z * 1.4, cy + dy * z * 1.4); ctx.lineTo(cx - dy * z, cy + dx * z); ctx.lineTo(cx + dy * z, cy - dx * z); ctx.closePath(); ctx.fill(); };
      for (let j = 0; j < 6; j++) { const d = cornerDir(j), s = j === 2 || j === 3 || j === 4 ? -1 : 1; tri(a0.x + d.x * (R + 0.05), a0.y + d.y * (R + 0.05), d.x * s, d.y * s); }
    }
  }

  return (
    <div ref={boxRef} class="board" style={px({ width: span, height: spanH })} data-testid="board" data-size={size} data-high={high} data-hex={dimHex(dm) ?? -1} data-flat={dimFlat(dm) ?? -1} data-margin={margin} data-view={store.view.join('.')} onWheel={wheel}>
      <canvas ref={glRef} style={px({ width: span, height: spanH, cursor: store.tool === 'select' && !store.mode ? 'default' : 'crosshair' })}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { if (!drag.current) mouse.current = null; }}
        onPointerCancel={() => { if (drag.current?.loose) drag.current.loose.held = false; drag.current = null; }} onContextMenu={(e) => e.preventDefault()} />
      <canvas ref={txRef} class="text" style={px({ width: span, height: spanH })} />
    </div>
  );
}
