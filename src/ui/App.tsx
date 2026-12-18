import { useEffect, useState } from 'preact/hooks';
import * as E from '../core/edit';
import { dimOf } from '../core/design';
import { store, testing, useStore } from '../app/store';
import { BoardView } from './BoardView';
import { GuideBar, Palette, Toolbar, TopBar, firstCard, pressCard } from './hud';
import { useLayout, type Layout } from './layout';
import { Popup } from './Popup';
import { TreeScreen } from './TreeScreen';
import { ZoneBar } from './ZoneBar';
import { DialogBox, ElementsScreen, Ending, SettingsModal, SlotScreen, SunModal, Toasts } from './screens';
import { Backdrop, CelCard, CelestialScreen, SkyLayer } from './Celestial';
import { px } from './px';
import { DiscoveryCard } from './Discovery';
import { EnergyPanel } from './EnergyPanel';

function onKey(e: KeyboardEvent) {
  const s = store, el = e.target as HTMLElement;
  // 슬롯을 고르는 동안은 화면의 버튼만 받는다
  if (s.screen === 'slots') return;
  // 에너지 조절 패널: 시나리오에서만 ` 키로 열고 닫는다 (입력 칸에 쓰는 중이 아니면)
  if (testing && e.code === 'Backquote' && !e.metaKey && !e.ctrlKey && !(e.target as HTMLElement).matches?.('input, textarea')) { e.preventDefault(); s.energyPanel = !s.energyPanel; s.notify(); return; }
  // 천체 카드가 떠 있으면 카드만 키를 받는다
  if (s.celCards.length && !s.dialog && s.screen !== 'ending') {
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space' || e.key === 'Escape') s.closeCard();
    else if (e.code === 'KeyJ') s.closeCard(true);
    return;
  }
  // 하늘 보기: H · Esc 로 돌아온다
  if (s.sky) { if (e.code === 'KeyH' || e.key === 'Escape') { e.preventDefault(); s.sky = false; s.notify(); } return; }
  // 첫 발견 카드가 떠 있으면 카드만 키를 받는다
  if (s.found.length && !s.dialog) {
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space' || e.key === 'Escape') s.foundInput('continue');
    else if (e.code === 'KeyE' && s.has('manual_quark_generator')) s.foundInput('codex');
    return;
  }
  if (e.code === 'Space' && !el.matches?.('input, textarea')) { e.preventDefault(); s.keepPlacing = true; return; }
  if (e.key === 'Escape') { e.preventDefault(); if (!s.locked) s.escape(); return; }
  if (s.locked) return;
  if (el.matches?.('input:not([type=radio]):not([type=checkbox])') || s.dialog || s.screen === 'ending') return;
  const mod = e.metaKey || e.ctrlKey;
  const toggle = (k: 'tree' | 'elements' | 'cel') => { s.screen = s.screen === k ? null : k; s.celPick = null; s.notify(); };
  if (!mod && !e.altKey && e.code === 'KeyT') return toggle('tree');
  if (!mod && !e.altKey && e.code === 'KeyJ' && s.has('celestial_assembler')) return toggle('cel');
  if (!mod && !e.altKey && e.code === 'KeyH' && s.game.celAt.length && !s.screen) { s.sky = true; s.notify(); return; }
  if (!mod && !e.altKey && e.code === 'KeyE' && s.has('manual_quark_generator')) return toggle('elements');
  if (s.screen) return;
  const p = s.place;
  if (mod) {
    if (e.code === 'KeyC' && s.sel.length) { e.preventDefault(); s.clip = E.copy(E.gridAt(s.game, p), s.sel); s.toast(`장치 ${s.clip?.cells.length ?? 0}개를 복사했다`); }
    if (e.code === 'KeyV' && s.clip) { e.preventDefault(); s.setTool('select'); s.pasting = true; s.sel = []; s.notify(); }
    return;
  }
  const tools = s.showPalette;
  // 같은 단의 옆 구역으로 (UI U5.6)
  const sides: Record<string, [number, number]> = { KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0] };
  if (sides[e.code] && s.view.length) { s.side(...sides[e.code]); return; }
  // 한글 입력 상태에서도 되도록 글자가 아니라 자판 자리로 본다
  switch (e.code) {
    case 'KeyB': if (s.showPalette) { const d = s.placing ?? firstCard(s); if (d) s.pick(d); } break;
    case 'KeyV': if (tools) s.setTool('select'); break;
    case 'KeyX': if (s.canDemolish) s.setTool('demolish'); break;
    case 'KeyL': if (tools) { s.showWires = !s.showWires; s.notify(); } break;
    case 'KeyP': if (tools) { s.showRates = !s.showRates; s.notify(); } break;
    case 'KeyR':
      if (s.placing) s.placing = { ...s.placing, rot: (s.placing.rot + 1) % 4 };
      else if (s.sel.length) E.rotate(s.game, p, s.sel);
      s.notify();
      break;
    case 'Delete': case 'Backspace': if (s.sel.length && s.canDemolish) { s.fail(E.remove(s.game, p, s.sel)); s.sel = s.sel.filter((i) => E.gridAt(s.game, p).cells[i]); s.notify(); } break;
    default: {
      const n = /^Digit([1-9])$/.exec(e.code);
      if (n && s.showPalette) pressCard(s, Number(n[1]) - 1);
    }
  }
}

/** 전환이 시작되는 점: 들어가면 누른 구역 자리, 나오면 떠난 구역 자리, 옆으로 가면 그쪽 */
function zoomStyle(z: ReturnType<typeof useStore>['zoom']): Record<string, string> {
  if (!z) return {};
  if (z.kind === 'side') return { '--dx': `${z.x * 30}%`, '--dy': `${z.y * 30}%` };
  return { transformOrigin: `${z.x * 100}% ${z.y * 100}%` };
}

/** 옆 구역 화살표 자리: 판 둘레 여백 안, 테두리 포트 화살표 옆 (위 · 아래는 왼쪽으로, 왼쪽 · 오른쪽은 아래로 비킨다) */
function sideAt(l: Layout, dx: number, dy: number) {
  const cx = l.x + l.span / 2, cy = l.y + l.spanH / 2, edge = 6;
  if (dy) return { left: cx - 64 - 16, top: dy < 0 ? l.y + edge : l.y + l.spanH - 32 - edge };
  return { left: dx < 0 ? l.x + edge : l.x + l.span - 32 - edge, top: cy + 56 - 16 };
}

export function App() {
  const s = useStore(), zone = s.view.length > 0, grid = E.gridAt(s.game, s.place), size = `${grid.size}x${grid.h ?? grid.size}`, l = useLayout(dimOf(grid), zone);
  const [port, setPort] = useState<number | null>(null);
  const key = s.view.join('.');
  useEffect(() => setPort(null), [key]);
  useEffect(() => {
    const release = (e: KeyboardEvent | FocusEvent) => { if (!('code' in e) || e.code === 'Space') store.keepPlacing = false; };
    addEventListener('keydown', onKey); addEventListener('keyup', release); addEventListener('blur', release);
    return () => { removeEventListener('keydown', onKey); removeEventListener('keyup', release); removeEventListener('blur', release); };
  }, []);
  return (
    <main class={s.sky ? 'sky-view' : ''}>
      <Backdrop />
      <div key={`z${s.zoom?.n ?? 0}`} class={`field ${s.zoom ? `zoom-${s.zoom.kind}` : ''}`} style={{ ...px({ left: l.x, top: l.y, width: l.span, height: l.spanH }), ...zoomStyle(s.zoom) }}><BoardView key={`${key}|${size}|${l.cell}`} cell={l.cell} margin={l.margin} onSupply={setPort} /></div>
      {zone && ([[-1, 0, '←', 'A'], [1, 0, '→', 'D'], [0, -1, '↑', 'W'], [0, 1, '↓', 'S']] as const).map(([dx, dy, t, k]) => (
        <button key={k} class="side-nav" data-side={k} disabled={!s.canSide(dx, dy)} title={`옆 구역으로 (${k})`} aria-label={`옆 구역으로 ${t}`} onClick={() => s.side(dx, dy)}
          style={px(sideAt(l, dx, dy))}>{t}</button>))}
      {!s.screen && port === null && <Popup x={l.x + l.margin * l.cell} y={l.y + l.margin * l.cell} cell={l.cell} />}
      {zone && <ZoneBar l={l} port={port} setPort={setPort} />}
      <TopBar />
      <GuideBar />
      <Palette />
      {s.screen === 'tree' && <TreeScreen />}
      {s.screen === 'elements' && <ElementsScreen />}
      <Toolbar />
      {s.screen === 'sun' && <SunModal />}
      {s.screen === 'cel' && <CelestialScreen />}
      {s.screen === 'settings' && <SettingsModal />}
      {s.screen === 'ending' && <Ending />}
      {s.screen === 'slots' && <SlotScreen />}
      <SkyLayer />
      <CelCard />
      <DiscoveryCard />
      {testing && s.energyPanel && <EnergyPanel />}
      <Toasts />
      <DialogBox />
    </main>
  );
}
