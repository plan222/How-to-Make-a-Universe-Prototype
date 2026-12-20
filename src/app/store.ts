import { useEffect, useReducer } from 'preact/hooks';
import { KIND_NAME, RES_NAME, isLimited, isManualGen, type BasicKind, type Made, type Res } from '../core/data';
import { isMade } from '../core/discoveries';
import { dimOf, type Device } from '../core/design';
import { dimH, dimW, inBoard, viewCenter } from '../core/hex';
import * as E from '../core/edit';
import { fmt, type Notation } from '../core/format';
import { catchSky, newGame, tick, type Game } from '../core/game';
import { SUN } from '../core/celestial';
import { deserialize, serialize } from '../core/save';
import { NODE, canDemolish, levelOf } from '../core/tree';
import { SCENARIOS } from './scenarios';

export type Tool = 'select' | 'place' | 'demolish';
export type Screen = null | 'tree' | 'elements' | 'settings' | 'sun' | 'ending' | 'cel' | 'slots';
export interface Dialog {
  title: string; body?: string; input?: string;
  ok: string; cancel?: string; danger?: boolean;
  onOk: (text: string) => void;
  onCancel?: () => void;
}
export interface Toast { id: number; text: string; kind: 'info' | 'warn' }
/** 떠오르는 글자. above 면 칸 위쪽 대기 배지보다 위에서 떠오른다 (클릭 강화) */
export interface Float { cell: number; text: string; born: number; color: string; above?: boolean }
export interface Settings { notation: Notation; showWires: boolean; showRates: boolean }

const SAVE_KEY = 'how-to-make-a-universe';
const SETTINGS_KEY = `${SAVE_KEY}:settings`;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

/** 저장 슬롯 셋. 켤 때마다 고른다. 슬롯 번호는 0 · 1 · 2 */
export const SLOTS = 3;
export const slotKey = (n: number) => `${SAVE_KEY}:slot${n + 1}`;
/** 고르기 화면에 보이는 요약. 저장 본문을 읽지 않고 보여 준다 */
export interface SlotInfo { time: number; stage: number; energy: number; savedAt: number; from?: string }
const infoKey = (n: number) => `${slotKey(n)}:info`;
export function slotInfo(n: number): SlotInfo | null {
  const text = read(slotKey(n));
  if (!text) return null;
  try { const i = JSON.parse(read(infoKey(n)) ?? 'null'); if (i) return i; } catch { /* 본문에서 읽는다 */ }
  // 요약이 없는 저장(슬롯 전의 저장)은 본문에서 한 번 읽는다
  try { const d = JSON.parse(text); return { time: +d.time || 0, stage: +d.stage || 0, energy: +d.energy || 0, savedAt: 0 }; } catch { return { time: 0, stage: 0, energy: 0, savedAt: 0 }; }
}
/** 슬롯이 생기기 전의 저장 하나는 슬롯 1 로 옮긴다 */
function migrate() {
  const old = read(SAVE_KEY);
  if (!old || read(slotKey(0))) return;
  try { localStorage.setItem(slotKey(0), old); localStorage.removeItem(SAVE_KEY); } catch { /* 저장이 막힌 브라우저 */ }
}
/** 처음부터 · 새로 시작 뒤 다시 열 때 바로 들어갈 슬롯 (이 탭에서만) */
const NEXT_KEY = `${SAVE_KEY}:next`;

const params = new URLSearchParams(location.search);
export const scenario = params.get('scenario');
/** 시나리오로 연 판인가. 시험용 도구(에너지 조절 패널)는 이때만 보인다 (ROADMAP B110) */
export const testing = !!scenario && !!SCENARIOS[scenario];

function loadSettings(): Settings {
  const base: Settings = { notation: 'sci', showWires: true, showRates: true };
  try { return { ...base, ...JSON.parse(read(SETTINGS_KEY) ?? '{}') }; } catch { return base; }
}

/** 팝업 버튼으로 들어가는 상태. 다음에 누르는 칸이 대상이다. zone 은 구역 복사 (UI U5.6) */
export type Mode = { kind: 'link'; from: number[] } | { kind: 'move'; cell: number; cells?: number[] } | { kind: 'zone'; src: Device; from: number };

/** 확장 연출 시간 · 입력을 잠그는 시간 (ms, UI U5.7) */
export const EXPAND_SHOW = 1800, EXPAND_LOCK = 1500;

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
  /** 보고 있는 구역 경로. 비면 판 전체 (UI U5.6) */
  view: number[] = [];
  sel: number[] = [];
  /** 포트가 열린 장치: 우클릭한 장치. 그 장치가 홀로 골라져 있는 동안만 포트가 보인다 */
  portCell = -1;
  /** 상세 패널을 연 장치. 우클릭하면 먼저 가운데에 `상세 보기` 버튼만 뜨고, 그걸 눌러야 패널이 열린다 */
  detail = -1;
  /** 1단 화면에서 마우스를 올린 칸 (좌표 경로 끝에 붙는다) */
  hoverCell = -1;
  /** 마지막 확장 연출: 시각(performance.now)과 단계 */
  expandAt = -1e9;
  expandStage = 0;
  /** 기본 장치 카드마다 고른 종류 */
  cardPick: Record<string, string> = {};
  showWires = this.settings.showWires;
  /** 장치마다 초당 생산량 꼬리표 (P). 끄면 고른 · 마우스를 올린 장치와 멈춘 장치만 */
  showRates = this.settings.showRates;
  screen: Screen = null;
  /** 천체 목록에서 고른 천체. null 이면 지금 목표 (UI 11.1) */
  celPick: number | null = null;
  /** 천체 카드 줄. 맨 앞이 지금 보이는 카드 (UI 11.9) */
  celCards: number[] = [];
  celCardAt = 0;
  /** 하늘 보기: 인터페이스와 판을 걷고 배경만 (UI 11.9) */
  sky = false;
  /** 에너지 조절 패널 (시험용, ` 키 · 설정). 시나리오에서만 연다 */
  energyPanel = false;
  /** 지나가는 천체를 눌러 받은 것. 잠깐 떠 있다 사라진다 (UI 11.8) */
  caught: { id: number; x: number; y: number; kind: 'star' | 'comet'; lines: string[]; born: number }[] = [];
  /** 판에서 조립기를 강조하는 시각 (천체 목록의 `판에서 조립기 보기`) */
  celFlash = -1e9;
  dialog: Dialog | null = null;
  toasts: Toast[] = [];
  /** 첫 발견 카드 줄. 맨 앞이 지금 보이는 카드 (UI 8.1) */
  found: Made[] = [];
  /** 초반 · 구역 안내와 첫 발견 카드를 숨기나. 시나리오에서는 모두 마친 것으로 보고 숨긴다. `&guide=1` 을 붙이면 띄운다 (ROADMAP B118) */
  noGuide = testing && params.get('guide') !== '1';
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
  /** 지금 이어서 자동 저장하는 슬롯. 고르기 전과 시나리오에서는 null — 게임이 멈춰 있고 자동 저장하지 않는다 */
  slot: number | null = null;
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
      return newGame();
    }
    migrate();
    // 처음부터를 누르고 다시 연 것이면 고르지 않고 그 슬롯으로 바로 들어간다
    let next: string | null = null;
    try { next = sessionStorage.getItem(NEXT_KEY); sessionStorage.removeItem(NEXT_KEY); } catch { /* 없으면 고른다 */ }
    if (next !== null) { this.slot = Number(next); return newGame(); }
    this.screen = 'slots';
    return newGame();
  }
  /** 슬롯을 골라 이어 하거나 (비었으면) 새로 시작한다 */
  openSlot(n: number) {
    const text = read(slotKey(n));
    let g: Game = newGame(), view: number[] = [];
    if (text) {
      try { const d = deserialize(text); g = d; view = d.view; } catch (e) {
        console.warn('저장을 읽지 못했습니다', e);
        try { localStorage.setItem(`${slotKey(n)}:broken`, text); } catch { /* 보관하지 못해도 새로 시작은 된다 */ }
        this.toast('저장을 읽지 못해 새로 시작합니다. 이전 저장은 따로 보관했습니다', 'warn');
      }
    }
    this.game = g; this.view = view; this.sel = []; this.slot = n; this.screen = null;
    this.save();
    this.notify();
  }
  /** 슬롯을 비운다 (되돌릴 수 없다) */
  clearSlot(n: number) {
    try { localStorage.removeItem(slotKey(n)); localStorage.removeItem(infoKey(n)); } catch { /* 저장이 막힌 브라우저 */ }
    this.notify();
  }
  /** 슬롯 n 에 지금 게임을 쓴다. 시나리오에서도 된다 (수동 저장). 성공하면 true */
  writeSlot(n: number): boolean {
    try {
      localStorage.setItem(slotKey(n), serialize(this.game, this.view));
      const info: SlotInfo = { time: this.game.time, stage: this.game.stage, energy: this.game.energy, savedAt: Date.now(), from: scenario ?? undefined };
      localStorage.setItem(infoKey(n), JSON.stringify(info));
      this.saveError = false;
      return true;
    } catch {
      if (!this.saveError) this.toast('저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요', 'warn');
      this.saveError = true;
      return false;
    }
  }
  /** 자동 저장: 고른 슬롯에만. 시나리오는 손으로 저장할 때만 쓴다 */
  save() {
    if (scenario || this.resetting || this.slot === null) return;
    this.writeSlot(this.slot);
  }
  /** 설정의 `여기에 저장` */
  saveTo(n: number) { if (this.writeSlot(n)) this.toast(`슬롯 ${n + 1} 에 저장했다`); this.notify(); }
  /** 지금 슬롯을 지우고 그 슬롯에서 새로 시작한다. 시나리오면 시나리오를 처음부터 */
  reset() {
    this.resetting = true;
    if (!scenario && this.slot !== null) {
      this.clearSlot(this.slot);
      try { sessionStorage.setItem(NEXT_KEY, String(this.slot)); } catch { /* 다시 고르게 된다 */ }
    }
    location.reload();
  }
  /** 슬롯 고르기 화면으로 (시나리오에서 나간다) */
  toSlots() {
    this.save();
    this.resetting = true;
    location.href = location.pathname;
  }
  /** 게임이 흐르는가: 슬롯을 고르기 전에는 멈춰 있다 */
  get running() { return !!scenario || this.slot !== null; }
  set(p: Partial<Settings>) {
    this.settings = { ...this.settings, ...p };
    if (p.showWires !== undefined) this.showWires = p.showWires;
    if (p.showRates !== undefined) this.showRates = p.showRates;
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
      else if (e.type === 'boost') this.floats.push({ cell: e.cell, text: `−${Math.round(e.amount * 100) / 100}초`, born: performance.now(), color: '#9fd0ff', above: true });
      else if (e.type === 'surge') this.floats.push({ cell: e.cell, text: `×${e.mult} · ${e.seconds}초`, born: performance.now(), color: '#ffc861' });
      else if (e.type === 'voidFull') this.toast('공허주머니가 가득 찼다', 'warn');
      else if (e.type === 'expand') this.expanded(e.stage);
      // 태양은 엔딩이 카드를 대신한다
      else if (e.type === 'celestial') { if (e.k !== SUN) { if (!this.celCards.length) this.celCardAt = performance.now(); this.celCards = [...this.celCards, e.k]; } this.save(); }
      else if (e.type === 'ending') { this.screen = 'ending'; this.sky = false; this.save(); }
    }
  }

  /** 첫 발견 카드를 줄에 세운다. replay 면 도감에서 다시 보는 것이라 연출 없이 맨 앞에 */
  showFound(r: Made, replay = false) {
    // 시나리오에서는 처음 만들어도 카드를 띄우지 않는다. 도감에서 다시 보기는 그대로 (B118)
    if (!replay && this.noGuide) return;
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

  get place(): E.Place { return { path: this.view }; }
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
  setTool(t: Tool) { this.tool = t; this.mode = null; this.pasting = false; if (t !== 'place') this.placing = null; if (t !== 'select') this.sel = []; this.notify(); }
  pick(d: Device) { this.tool = 'place'; this.mode = null; this.pasting = false; this.placing = { ...d, rot: this.placing?.kind === d.kind ? this.placing.rot : 0 }; this.sel = []; this.notify(); }
  isManualGen(i: number) { const d = i >= 0 ? E.gridAt(this.game, this.place).cells[i] : null; return !!d && isManualGen(d.kind); }
  fail(f: E.Fail | null) { if (f) this.toast(E.FAIL_TEXT[f], 'warn'); }

  // ── 단 보기 (UI U5.6) ──
  /** 구역 격자 화면인가 */
  get zoneLevel() { return !E.isCellLevel(this.game, this.place); }
  /** 확장 연출 중에는 입력을 받지 않는다 (시뮬레이션은 돈다) */
  get locked() { return performance.now() - this.expandAt < EXPAND_LOCK; }
  /** 단을 오르내릴 때의 0.3초 전환: 들어가면 누른 구역에서 커지고, 나오면 그 구역으로 줄어든다. side 는 옆으로 밀린다 (UI U5.6) */
  zoom: { kind: 'in' | 'out' | 'side'; x: number; y: number; n: number } | null = null;
  /** 해금 트리를 이 노드에 맞춰 강조한 채 연다 (천체 목표가 막힌 조합법을 누를 때) */
  treeFocus: string | null = null;
  /** 잠깐 번쩍이는 칸 (밀린 조립기 알림) */
  flash: { cell: number; until: number } | null = null;
  private go(view: number[], zoom: Store['zoom'] = null) {
    this.zoom = zoom ? { ...zoom, n: (this.zoom?.n ?? 0) + 1 } : null;
    this.view = view; this.sel = []; this.mode = null; this.pasting = false; this.hoverCell = -1;
    if (this.placing && !this.usable(this.placing)) { this.placing = null; this.tool = 'select'; }
    this.notify();
  }
  /** 구역을 눌러 한 단 아래로 */
  enter(i: number) {
    const c = E.gridAt(this.game, this.place).cells[i];
    if (!this.zoneLevel || c?.kind === 'celestial') { if (c?.kind === 'celestial') this.openCel(); return; }
    this.go([...this.view, i], { kind: 'in', ...this.cellFrac(this.view.length, i), n: 0 });
  }
  /** 경로의 그 깊이로 올라간다. 0 이면 판 전체 */
  up(depth = this.view.length - 1) {
    if (depth >= 0 && depth < this.view.length) this.go(this.view.slice(0, depth), { kind: 'out', ...this.cellFrac(depth, this.view[depth]), n: 0 });
  }
  /** 그 깊이 격자에서 칸 i 의 가운데 (판 한 변을 1 로) */
  private cellFrac(depth: number, i: number) {
    const n = dimOf(E.gridAt(this.game, this.place, depth));
    const c = viewCenter(n, i);
    return { x: c.x / dimW(n), y: c.y / dimH(n) };
  }
  /** 천체 조립기를 누르면: 태양은 태양 상세, 나머지는 천체 목록 */
  openCel() { this.screen = this.game.cel.k === SUN ? 'sun' : 'cel'; this.celPick = null; this.notify(); }
  /** 천체 조립기가 놓인 단으로 가서 그 칸을 강조한다 */
  showCel(path: number[]) { this.screen = null; this.go(path); this.celFlash = performance.now(); }
  /** 그쪽에 옆 구역이 있는가 */
  canSide(dx: number, dy: number) {
    if (!this.view.length) return false;
    const parent = E.gridAt(this.game, this.place, this.view.length - 1), n = parent.size, i = this.view[this.view.length - 1];
    const x = (i % n) + dx, y = Math.floor(i / n) + dy;
    return x >= 0 && y >= 0 && x < n && y < (parent.h ?? n) && inBoard(dimOf(parent), y * n + x) && parent.cells[y * n + x]?.kind !== 'celestial';
  }
  /** 같은 단의 다른 구역으로 바로 (구역 지도). 연출은 그쪽 방향으로 민다 */
  jump(k: number) {
    if (!this.view.length) return;
    const parent = E.gridAt(this.game, this.place, this.view.length - 1), n = parent.size, i = this.view[this.view.length - 1];
    if (k === i || !inBoard(dimOf(parent), k) || parent.cells[k]?.kind === 'celestial') return;
    this.go([...this.view.slice(0, -1), k], { kind: 'side', x: Math.sign((k % n) - (i % n)), y: Math.sign(Math.floor(k / n) - Math.floor(i / n)), n: 0 });
  }
  /** 같은 단의 옆 구역으로 (W A S D) */
  side(dx: number, dy: number) {
    if (!this.canSide(dx, dy)) return;
    const parent = E.gridAt(this.game, this.place, this.view.length - 1), n = parent.size, i = this.view[this.view.length - 1];
    this.go([...this.view.slice(0, -1), i + dy * n + dx], { kind: 'side', x: dx, y: dy, n: 0 });
  }
  private expanded(stage: number) {
    this.expandAt = performance.now(); this.expandStage = stage;
    this.screen = null;
    this.go([]);
  }
  usable(d: Device) { return E.canUse(this.game, d) && !E.fitFail(this.game, this.place, d) && !this.limitFull(d) && !E.buyFail(this.game, this.place, d); }
  /** 한도에 세는 장치인데 이 화면의 한도가 찼는가 (PRD 4.1) */
  limitFull(d: Device) { return isLimited(d.kind) && E.isCellLevel(this.game, this.place) && E.limitLeft(this.game, this.place) < 1; }
  money(cost: number) {
    const n = this.settings.notation;
    return cost > 0 ? `에너지 ${fmt(cost, n)} 을 냅니다` : cost < 0 ? `에너지 ${fmt(-cost, n)} 을 돌려받습니다` : '에너지가 들지 않습니다';
  }
  /** 천체 카드를 닫는다. 뜬 뒤 0.6초는 받지 않는다 */
  closeCard(list = false) {
    if (!this.celCards.length || performance.now() - this.celCardAt < FOUND_LOCK) return;
    this.celCards = this.celCards.slice(1); this.celCardAt = performance.now();
    if (list) { this.screen = 'cel'; this.celPick = null; }
    this.notify();
  }
  /** 지나가는 천체를 눌렀다. 받은 것을 그 자리에 잠깐 띄운다 */
  catchSky(id: number, x: number, y: number) {
    const r = catchSky(this.game, id), n = this.settings.notation;
    if (!r) return;
    const lines = r.kind === 'comet'
      ? ['핼리 혜성 — 눌렀다', `${this.game.stats.comet_time}초 동안 판 전체 ×${this.game.stats.auto_click_mult} (클릭 가속 배율)`, '다음 통과까지 76초']
      : ['+ 판 전체 10초치', `에너지 +${fmt(r.energy, n)}`, (Object.entries(r.made) as [Res, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${RES_NAME[k]} +${fmt(v, n)}`).join(' · ') || '만드는 것이 없다', ...(r.cel ? ['천체 조립기에도 10초치'] : [])];
    this.caught = [...this.caught.filter((c) => performance.now() - c.born < 2400), { id, x, y, kind: r.kind, lines, born: performance.now() }];
    setTimeout(() => this.notify(), 2500);
    this.notify();
  }
  escape() {
    if (this.sky) { this.sky = false; this.notify(); return; }
    if (this.dialog) this.dialog = null;
    else if (this.screen) { if (this.screen !== 'ending' && this.screen !== 'slots') this.screen = null; }
    else if (this.mode) this.mode = null;
    else if (this.pasting || this.tool !== 'select') { this.setTool('select'); return; }
    else if (this.sel.length) this.sel = [];
    else if (this.view.length) { this.up(); return; }
    this.notify();
  }

  // ── 드러나는 순서 (UI U4) ──
  has(id: string) { return levelOf(this.game.levels, id) > 0; }
  get showPalette() { return this.has('manual_quark_generator'); }
  get canDemolish() { return canDemolish(this.game.levels); }
  get stage() { return this.game.stage; }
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
export const deviceName = (d: Device) => (d.kind === 'zone' ? E.zoneName(store.game, d) : KIND_NAME[d.kind as BasicKind]);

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
    if (store.running) while (left > 1e-4) { const dt = Math.min(step, left); tick(store.game, dt); left -= dt; }
    if (now - shown > 100) { shown = now; store.notify(); }
    if (now - saved > 5000) { saved = now; store.save(); }
  }, 50);
  addEventListener('pagehide', () => store.save());
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.save(); });
  setTimeout(() => { store.booted = true; }, 500);
}
