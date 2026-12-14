import { useEffect, useState } from 'preact/hooks';
import * as E from '../core/edit';
import { store, useStore } from '../app/store';
import { BoardView } from './BoardView';
import { GuideBar, Palette, Toolbar, TopBar, firstCard, pressCard } from './hud';
import { useLayout } from './layout';
import { Popup } from './Popup';
import { TreeScreen } from './TreeScreen';
import { ZoneBar } from './ZoneBar';
import { DialogBox, ElementsScreen, Ending, SettingsModal, StarModal, Toasts } from './screens';
import { px } from './px';
import { DiscoveryCard } from './Discovery';

function onKey(e: KeyboardEvent) {
  const s = store, el = e.target as HTMLElement;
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
  const toggle = (k: 'tree' | 'elements') => { s.screen = s.screen === k ? null : k; s.notify(); };
  if (!mod && !e.altKey && e.code === 'KeyT') return toggle('tree');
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
    case 'KeyC': if (tools) s.setTool('wire'); break;
    case 'KeyV': if (tools) s.setTool('select'); break;
    case 'KeyX': if (s.canDemolish) s.setTool('demolish'); break;
    case 'KeyL': if (tools) { s.showWires = !s.showWires; s.notify(); } break;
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

export function App() {
  const s = useStore(), zone = s.view.length > 0, size = E.gridAt(s.game, s.place).size, l = useLayout(size, zone);
  const [port, setPort] = useState<number | null>(null);
  const key = s.view.join('.');
  useEffect(() => setPort(null), [key]);
  useEffect(() => {
    const release = (e: KeyboardEvent | FocusEvent) => { if (!('code' in e) || e.code === 'Space') store.keepPlacing = false; };
    addEventListener('keydown', onKey); addEventListener('keyup', release); addEventListener('blur', release);
    return () => { removeEventListener('keydown', onKey); removeEventListener('keyup', release); removeEventListener('blur', release); };
  }, []);
  return (
    <main>
      <div class="field" style={px({ left: l.x, top: l.y, width: l.span, height: l.span })}><BoardView key={`${key}|${size}|${l.cell}`} cell={l.cell} margin={l.margin} onSupply={setPort} /></div>
      {!s.screen && port === null && <Popup x={l.x + l.margin * l.cell} y={l.y + l.margin * l.cell} cell={l.cell} />}
      {zone && <ZoneBar l={l} port={port} setPort={setPort} />}
      <TopBar />
      <GuideBar />
      <Palette />
      {s.screen === 'tree' && <TreeScreen />}
      {s.screen === 'elements' && <ElementsScreen />}
      <Toolbar />
      {s.screen === 'star' && <StarModal />}
      {s.screen === 'settings' && <SettingsModal />}
      {s.screen === 'ending' && <Ending />}
      <DiscoveryCard />
      <Toasts />
      <DialogBox />
    </main>
  );
}
