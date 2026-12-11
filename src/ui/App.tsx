import { useEffect } from 'preact/hooks';
import * as E from '../core/edit';
import { store, useStore } from '../app/store';
import { BoardView } from './BoardView';
import { GuideBar, Palette, Toolbar, TopBar, basicDevices } from './hud';
import { MAIN_MARGIN, useLayout } from './layout';
import { Popup } from './Popup';
import { TreeScreen } from './TreeScreen';
import { WarpWindow } from './WarpWindow';
import { BlueprintPicker, DialogBox, ElementsScreen, Ending, SettingsModal, StarModal, Toasts } from './screens';
import { px } from './px';

function onKey(e: KeyboardEvent) {
  const s = store, el = e.target as HTMLElement;
  if (e.key === 'Escape') { e.preventDefault(); s.escape(); return; }
  if (el.matches?.('input:not([type=radio]):not([type=checkbox])') || s.dialog || s.screen === 'ending') return;
  const mod = e.metaKey || e.ctrlKey;
  const toggle = (k: 'tree' | 'elements') => { s.screen = s.screen === k ? null : k; s.notify(); };
  if (!mod && !e.altKey && e.code === 'KeyT') return toggle('tree');
  if (!mod && !e.altKey && e.code === 'KeyE' && s.has('manual_quark_generator')) return toggle('elements');
  if (s.screen) return;
  const p = s.place;
  if (mod) {
    if (!s.has('warp_1')) return;
    if (e.code === 'KeyC' && s.sel.length) { e.preventDefault(); s.clip = E.copy(E.gridAt(s.game, p), s.sel); s.toast(`장치 ${s.clip?.cells.length ?? 0}개를 복사했다`); }
    if (e.code === 'KeyV' && s.clip) { e.preventDefault(); s.setTool('select'); s.pasting = true; s.sel = []; s.notify(); }
    return;
  }
  const tools = s.showPalette;
  // 한글 입력 상태에서도 되도록 글자가 아니라 자판 자리로 본다
  switch (e.code) {
    case 'KeyB': if (s.showPalette) s.pick(s.placing ?? basicDevices(s.game)[0]); break;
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
      const d = n && s.showPalette ? basicDevices(s.game)[Number(n[1]) - 1] : null;
      if (d) { if (s.usable(d)) s.pick(d); else s.fail('tier'); }
    }
  }
}

export function App() {
  const s = useStore(), l = useLayout();
  useEffect(() => { addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey); }, []);
  return (
    <main onPointerDown={(e) => { if (e.target === e.currentTarget && s.open) s.closeAll(); }}>
      <div class={`field ${s.open ? 'behind' : ''}`} style={px({ left: l.x, top: l.y })}><BoardView key={l.cell} main cell={l.cell} margin={MAIN_MARGIN} /></div>
      {s.open ? <WarpWindow l={l} /> : !s.screen && <Popup main x={l.x + MAIN_MARGIN * l.cell} y={l.y + MAIN_MARGIN * l.cell} cell={l.cell} />}
      <TopBar />
      <GuideBar />
      <Palette />
      {s.screen === 'tree' && <TreeScreen />}
      {s.screen === 'elements' && <ElementsScreen />}
      <Toolbar />
      {s.screen === 'star' && <StarModal />}
      {s.screen === 'settings' && <SettingsModal />}
      {s.screen === 'blueprints' && <BlueprintPicker />}
      {s.screen === 'ending' && <Ending />}
      <Toasts />
      <DialogBox />
    </main>
  );
}
