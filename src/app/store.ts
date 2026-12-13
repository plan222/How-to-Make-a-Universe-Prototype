import { useEffect, useReducer } from 'preact/hooks';
import { KIND_NAME, isManualGen, type BasicKind, type Made, type Res } from '../core/data';
import { isMade } from '../core/discoveries';
import type { Device } from '../core/design';
import * as E from '../core/edit';
import { fmt, type Notation } from '../core/format';
import { newGame, tick, type Game } from '../core/game';
import { deserialize, serialize } from '../core/save';
import { NODE, canDemolish, levelOf, maxTier } from '../core/tree';
import { SCENARIOS } from './scenarios';

export type Tool = 'select' | 'place' | 'wire' | 'demolish';
export type Screen = null | 'tree' | 'elements' | 'settings' | 'star' | 'ending' | 'blueprints';
export interface Dialog {
  title: string; body?: string; input?: string;
  ok: string; cancel?: string; danger?: boolean;
  onOk: (text: string) => void;
  onCancel?: () => void;
}
export interface Toast { id: number; text: string; kind: 'info' | 'warn' }
export interface Float { cell: number; text: string; born: number; color: string }
export interface Settings { notation: Notation; showWires: boolean }

const SAVE_KEY = 'how-to-make-a-universe';
const SETTINGS_KEY = `${SAVE_KEY}:settings`;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

const params = new URLSearchParams(location.search);
export const scenario = params.get('scenario');

function loadSettings(): Settings {
  const base: Settings = { notation: 'sci', showWires: true };
  try { return { ...base, ...JSON.parse(read(SETTINGS_KEY) ?? '{}') }; } catch { return base; }
}

/** 팝업 버튼으로 들어가는 상태. 다음에 누르는 칸이 대상이다 */
export type Mode = { kind: 'link'; from: number[] } | { kind: 'move'; cell: number; cells?: number[] };

/** 카드가 뜬 뒤 닫기 입력을 받지 않는 시간 · 연출 전체 시간 (ms) */
export const FOUND_LOCK = 600, FOUND_SHOW = 1600;

export class Store {
  game: Game;
  settings = loadSettings();
  tool: Tool = 'select';
  mode: Mode | null = null;
  placing: Device | null = null;
  /** 스페이스를 누르고 있는 동안은 놓아도 배치가 끝나지 않는다 */
  keepPlacing = false;
  clip: E.Clip | null = null;
  pasting = false;
  open: E.Place | null = null;
  main = E.mainPlace();
  sel: number[] = [];
  /** 기본 장치 카드마다 고른 종류(장치 이름, 공간 왜곡 장치는 단계) */
  cardPick: Record<string, string | number> = {};
  showWires = this.settings.showWires;
  screen: Screen = null;
  /** 항성 상세를 연 칸 */
  starCell = 0;
  /** 청사진 선택 화면이 바꿀 공간 왜곡 장치 */
  bpTarget: { place: E.Place; cell: number } | null = null;
  dialog: Dialog | null = null;
  toasts: Toast[] = [];
  /** 첫 발견 카드 줄. 맨 앞이 지금 보이는 카드 (UI 8.1) */
  found: Made[] = [];
  /** 지금 카드가 뜬 시각(performance.now) */
  foundAt = 0;
  /** 연출을 건너뛰었거나 도감에서 다시 보는 중이면 완성된 모습으로 */
  foundSkip = false;
  /** 도감을 열 때 처음 가리킬 칸 */
  codexFocus: Res | null = null;
  floats: Float[] = [];
  /** 켜진 뒤 새로 나타나는 UI 에만 등장 연출을 쓴다 */
  booted = false;
  saveError = false;
  private subs = new Set<() => void>();
  private toastId = 0;
  private resetting = false;

  constructor() {
    this.game = this.boot();
  }
  private boot(): Game {
    if (scenario) {
      const s = SCENARIOS[scenario];
      if (s) return s.make();
      setTimeout(() => this.toast(`없는 시나리오: ${scenario}`, 'warn'));
      this.resetting = true; // 오타로 연 창이 실제 저장을 건드리지 않게
      return newGame();
    }
    const text = read(SAVE_KEY);
    if (!text) return newGame();
    try { return deserialize(text); } catch (e) {
      console.warn('저장을 읽지 못했습니다', e);
      try { localStorage.setItem(`${SAVE_KEY}:broken`, text); } catch { /* 보관하지 못해도 새로 시작은 된다 */ }
      setTimeout(() => this.toast('저장을 읽지 못해 새로 시작합니다. 이전 저장은 따로 보관했습니다', 'warn'));
      return newGame();
    }
  }
  save() {
    if (scenario || this.resetting) return;
    try { localStorage.setItem(SAVE_KEY, serialize(this.game)); this.saveError = false; } catch {
      if (!this.saveError) this.toast('저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요', 'warn');
      this.saveError = true;
    }
  }
  reset() {
    this.resetting = true;
    if (!scenario) try { localStorage.removeItem(SAVE_KEY); } catch { /* 저장이 막힌 브라우저 */ }
    location.reload();
  }
  set(p: Partial<Settings>) {
    this.settings = { ...this.settings, ...p };
    if (p.showWires !== undefined) this.showWires = p.showWires;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* 이번 실행에만 적용된다 */ }
    this.notify();
  }

  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  notify() { this.drain(); this.subs.forEach((f) => f()); }
  toast(text: string, kind: Toast['kind'] = 'info') {
    if (this.toasts.some((t) => t.text === text)) return;
    const id = ++this.toastId;
    this.toasts = [...this.toasts, { id, text, kind }].slice(-3);
    setTimeout(() => { this.toasts = this.toasts.filter((t) => t.id !== id); this.notify(); }, 3000);
    this.subs.forEach((f) => f());
  }
  private drain() {
    const ev = this.game.events;
    if (!ev.length) return;
    this.game.events = [];
    for (const e of ev) {
      if (e.type === 'unlock') { const n = NODE[e.node], l = levelOf(this.game.levels, e.node); this.toast(`해금: ${n.name}${n.maxLevel > 1 ? ` Lv.${l}` : ''}`); }
      else if (e.type === 'register') { if (isMade(e.res)) this.showFound(e.res); }
      else if (e.type === 'made') { if (e.energy > 0) this.floats.push({ cell: e.cell, text: `+${e.energy}`, born: performance.now(), color: '#ffd84a' }); }
      else if (e.type === 'boost') this.floats.push({ cell: e.cell, text: `−${Math.round(e.amount * 100) / 100}초`, born: performance.now(), color: '#9fd0ff' });
      else if (e.type === 'surge') this.floats.push({ cell: e.cell, text: `×${e.mult} · ${e.seconds}초`, born: performance.now(), color: '#ffc861' });
      else if (e.type === 'voidFull') this.toast('공허주머니가 가득 찼다', 'warn');
      else if (e.type === 'outdated') this.toast(`${e.name}: 구버전 ${fmt(e.count)}개`);
      else if (e.type === 'ending') { this.closeAll(); this.screen = 'ending'; this.save(); }
    }
  }

  /** 첫 발견 카드를 줄에 세운다. replay 면 도감에서 다시 보는 것이라 연출 없이 맨 앞에 */
  showFound(r: Made, replay = false) {
    if (replay) { this.found = [r, ...this.found.filter((x) => x !== r)]; this.foundAt = performance.now(); this.foundSkip = true; }
    else if (!this.found.includes(r)) {
      if (!this.found.length) { this.foundAt = performance.now(); this.foundSkip = false; }
      this.found = [...this.found, r];
    }
    this.notify();
  }
  /** 카드에 들어온 입력. 뜬 뒤 0.6초는 받지 않고(판을 누르던 손이 닫지 않게), 연출 중 첫 입력은 건너뛰기다 */
  foundInput(act: 'continue' | 'codex') {
    const r = this.found[0];
    if (!r) return;
    const t = performance.now() - this.foundAt;
    if (!this.foundSkip) {
      if (t < FOUND_LOCK) return;
      if (t < FOUND_SHOW) { this.foundSkip = true; this.notify(); return; }
    }
    this.found = this.found.slice(1);
    this.foundAt = performance.now(); this.foundSkip = false;
    if (act === 'codex') { this.screen = 'elements'; this.codexFocus = r; }
    this.notify();
  }

  get place(): E.Place { return this.open ?? this.main; }
  setMode(m: Mode | null) { this.mode = m; this.tool = 'select'; this.placing = null; this.pasting = false; this.notify(); }
  /** 이을 곳을 눌렀다. 실패하면 이유를 알리고 그대로 기다린다 */
  linkTo(to: number, prefer = -1) {
    if (this.mode?.kind !== 'link') return;
    let done = 0, err: string | null = null;
    for (const f of this.mode.from) { const e = f === to ? null : E.connect(this.game, this.place, f, to, prefer); if (e) err = e; else if (f !== to) done++; }
    // 우클릭으로 연 생성기 메뉴는 할 일을 마치면 닫힌다. 다시 뜨면 옆 생성기를 가린다
    if (done) { if (this.mode.from.some((f) => this.isManualGen(f))) this.sel = []; this.mode = null; this.toast(done > 1 ? `${done}개를 이었다` : '이었다'); } else this.toast(err ?? '자기 자신에는 이을 수 없다', 'warn');
    this.notify();
  }
  setTool(t: Tool) { this.tool = t; this.mode = null; this.pasting = false; if (t !== 'place') this.placing = null; if (t !== 'wire' && t !== 'select') this.sel = []; this.notify(); }
  pick(d: Device) { this.tool = 'place'; this.mode = null; this.pasting = false; this.placing = { ...d, rot: this.placing?.kind === d.kind ? this.placing.rot : 0 }; this.sel = []; this.notify(); }
  isManualGen(i: number) { const d = i >= 0 ? E.gridAt(this.game, this.place).cells[i] : null; return !!d && isManualGen(d.kind); }
  fail(f: E.Fail | null) { if (f) this.toast(E.FAIL_TEXT[f], 'warn'); }

  // ── 펼침 창 ──
  openCell(i: number) {
    this.mode = null;
    const base = this.open;
    this.open = base ? { ...base, path: [...base.path, i], dirty: [...base.dirty, false] } : { root: 'main', path: [i], dirty: [false] };
    this.sel = [];
    this.checkPlacing();
    this.notify();
  }
  openBlueprint(id: number) {
    this.closeAll();
    const b = E.bpOf(this.game, id)!;
    this.open = { root: { bp: id, draft: b.design }, path: [], dirty: [false] };
    this.sel = []; this.checkPlacing();
    this.notify();
  }
  /** n 겹만 남기고 닫는다. 닫는 겹은 청사진에 반영한다 */
  closeTo(n: number) {
    const p = this.open;
    this.mode = null;
    if (!p) return;
    const old = E.commit(this.game, p, n);
    const cut = E.layers(p) - n;
    this.open = n <= 0 ? null : { root: p.root, path: p.path.slice(0, p.path.length - cut), dirty: p.dirty.slice(0, n) };
    this.sel = [];
    this.askReplace(old);
    this.notify();
  }
  closeAll() { this.closeTo(0); }
  /** 편집 완료: 맨 안쪽 창을 닫는다. 청사진과 이어지지 않은 장치를 고쳤으면 청사진으로 저장할지 묻는다 */
  finishEdit(n = this.open ? E.layers(this.open) - 1 : 0) {
    const p = this.open;
    if (!p) return;
    const k = E.layers(p) - 1, d = E.gridAt(this.game, p);
    if (p.root !== 'main' || E.linkedBp(this.game, p, k) !== undefined || !p.dirty[k] || !d.cells.some((c) => c)) { this.closeTo(n); return; }
    const name = E.defaultName(this.game, d as never);
    this.dialog = {
      title: '청사진으로 저장하시겠습니까?', body: '저장하면 다른 공간 왜곡 장치에서 ‘청사진 선택’으로 같은 설계를 쓸 수 있습니다.',
      input: name, ok: '저장', cancel: '저장 안 함',
      onOk: (t) => { E.saveBlueprint(this.game, p, t.trim() || name); this.toast('청사진에 저장했다'); this.closeTo(n); },
      onCancel: () => this.closeTo(n),
    };
    this.notify();
  }
  openBlueprints(place: E.Place, cell: number) { this.bpTarget = { place, cell }; this.screen = 'blueprints'; this.notify(); }
  private checkPlacing() {
    if (this.placing && !this.usable(this.placing)) { this.placing = null; this.tool = 'select'; }
  }
  usable(d: Device) {
    const tier = E.gridAt(this.game, this.place).tier;
    return E.canUse(this.game, d) && (tier === undefined || (!d.kind.startsWith('manual') && (d.design?.tier ?? 0) < tier));
  }
  askReplace(ids: number[]) {
    const id = ids[ids.length - 1];
    if (id === undefined) return;
    const g = this.game, b = E.bpOf(g, id)!, { old } = E.countPlaced(g, id);
    const cost = E.upgradeCost(g, E.allCells(g), id);
    this.dialog = {
      title: `판에 구버전 ${fmt(old, this.settings.notation)}개가 있습니다`,
      body: `“${b.name}” 의 설계가 바뀌었습니다. 지금 전부 교체하면 ${this.money(cost)}.`,
      ok: '지금 전부 교체', cancel: '나중에', onOk: () => this.replaceAll(id),
    };
  }
  money(cost: number) {
    const n = this.settings.notation;
    return cost > 0 ? `에너지 ${fmt(cost, n)} 을 냅니다` : cost < 0 ? `에너지 ${fmt(-cost, n)} 을 돌려받습니다` : '에너지가 들지 않습니다';
  }
  replaceAll(id: number) {
    const f = E.upgrade(this.game, E.allCells(this.game), id);
    if (f) this.fail(f); else this.toast('구버전을 모두 교체했다');
    this.notify();
  }
  escape() {
    if (this.dialog) this.dialog = null;
    else if (this.screen) { if (this.screen !== 'ending') this.screen = null; }
    else if (this.mode) this.mode = null;
    else if (this.pasting || this.tool !== 'select') { this.setTool('select'); return; }
    else if (this.open) { this.finishEdit(); return; }
    else this.sel = [];
    this.notify();
  }

  // ── 드러나는 순서 (UI U4) ──
  has(id: string) { return levelOf(this.game.levels, id) > 0; }
  get showPalette() { return this.has('manual_quark_generator'); }
  get canDemolish() { return canDemolish(this.game.levels); }
  get tier() { return maxTier(this.game.levels); }
}

export const store = new Store();
// 브라우저 테스트가 상태를 확인하는 창구
if (import.meta.env.DEV) (window as unknown as { store: Store }).store = store;
/** 화면이 바뀔 때마다 다시 그린다 */
export function useStore(): Store {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => store.subscribe(() => force(0)), []);
  return store;
}
export const deviceName = (d: Device) => (d.kind === 'warp' ? `${E.bpOf(store.game, d.bp)?.name ?? KIND_NAME.warp}` : KIND_NAME[d.kind as BasicKind]);

/** 게임 루프. 다른 탭에 가 있어도 켜져 있는 동안은 돈다. 꺼 둔 시간은 세지 않는다 */
export function startLoop() {
  const STEP = 0.05;
  let last = performance.now(), shown = 0, saved = last;
  setInterval(() => {
    const now = performance.now();
    // 브라우저가 뒤쪽 탭을 1분에 한 번만 깨우기도 한다
    let left = Math.min((now - last) / 1000, 65);
    last = now;
    const step = left > 2 ? 0.25 : STEP;
    while (left > 1e-4) { const dt = Math.min(step, left); tick(store.game, dt); left -= dt; }
    if (now - shown > 100) { shown = now; store.notify(); }
    if (now - saved > 5000) { saved = now; store.save(); }
  }, 50);
  addEventListener('pagehide', () => store.save());
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.save(); });
  setTimeout(() => { store.booted = true; }, 500);
}
