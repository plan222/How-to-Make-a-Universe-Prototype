import { useState } from 'preact/hooks';
import { KIND_NAME, PRICE, RES_NAME, type BasicKind, type Res } from '../core/data';
import { starPercent } from '../core/analysis';
import { price, type Device } from '../core/design';
import * as E from '../core/edit';
import { fmtTime } from '../core/format';
import { bestStar, discardVoid, have, income, madeRate, nextGoal, voidTotal, type Game } from '../core/game';
import { NODE, kindUnlocked, levelOf, nextCost } from '../core/tree';
import { useStore, type Store, type Tool } from '../app/store';
import { guide } from './guide';
import { deviceHelp } from './help';
import { px } from './px';
import { Cost, DeviceIcon, ResIcon, Reveal, num } from './bits';

/** 지금 할 일 한 줄. 튜토리얼은 이것과 강조로 대신한다 (UI U4) */
export function GuideBar() {
  const s = useStore(), t = s.mode?.kind === 'link' && !guide(s) ? '받을 장치를 누르면 이어진다 · Esc 취소'
    : s.mode?.kind === 'move' ? (s.mode.cells ? '옮길 자리를 누르기 · 장치들이 함께 옮겨진다 · Esc 취소' : '옮길 빈 칸을 누르기 · Esc 취소') : guide(s)?.text;
  return t && s.screen !== 'elements' && s.screen !== 'ending' ? <div class="guide" data-testid="guide" key={t.split('—')[0]}>{t}</div> : null;
}
export const pulse = (s: Store, key: string) => (guide(s)?.ui?.includes(key) ? 'pulse' : '');

export function TopBar() {
  const s = useStore(), g = s.game, goal = nextGoal(g), star = bestStar(g);
  const cost = goal ? nextCost(g.levels, NODE[goal]) : null;
  const rate = income(g), needE = cost?.find((c) => c.res === 'energy')?.amount ?? 0;
  const wait = needE <= g.energy ? 0 : rate > 0 ? (needE - g.energy) / rate : Infinity;
  return (
    <header class="top panel">
      <div class="stat energy" data-testid="energy"><ResIcon res="energy" size={30} /><div><b>{num(g.energy)}</b><small>+{num(rate)}/초</small></div></div>
      {s.has('auto_generators') && <Reveal from="top" class="stat"><ResIcon res="hydrogen" size={30} /><div><b>{num(madeRate(g, 'hydrogen'))}/초</b><small>수소</small></div></Reveal>}
      {s.stage >= 2 && <Reveal from="top" class="stat where"><Where /></Reveal>}
      <button class={`goal ${cost?.every((c) => have(g, c.res) >= c.amount) && goal ? 'ready' : ''}`} onClick={() => { s.screen = 'tree'; s.notify(); }}>
        <small>{g.pinned ? '고정한 목표' : '다음 목표'}</small>
        {goal && cost ? <><b>{NODE[goal].name}{NODE[goal].maxLevel > 1 ? ` Lv.${levelOf(g.levels, goal) + 1}` : ''}</b><Cost list={cost.map((c) => ({ ...c, have: have(g, c.res) }))} /><span class="wait">{wait === 0 ? (cost.every((c) => have(g, c.res) >= c.amount) ? '지금 살 수 있음' : '재료가 모자람') : Number.isFinite(wait) ? `약 ${fmtTime(wait)}` : ''}</span></> : <b>모두 해금했다</b>}
      </button>
      {star && <Reveal from="top" class="stat sun"><button onClick={() => { s.starCell = star.cell; s.screen = 'star'; s.notify(); }}><i class="sun-dot" /><div><b>태양의 {starPercent(star.amount).toFixed(1)}%</b><small>항성 조립기</small></div></button></Reveal>}
      <button class="gear" title="설정" aria-label="설정" onClick={() => { s.screen = s.screen === 'settings' ? null : 'settings'; s.notify(); }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3.2" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" stroke-linecap="round" /></svg>
      </button>
    </header>
  );
}

/** 위치: 뒤로가기 + 좌표 경로 `전체 › B2 › C3`. 마디를 누르면 그 단으로. 1단 화면에서는 올린 칸 좌표가 붙는다 (UI U5.6) */
function Where() {
  const s = useStore(), g = s.game, v = s.view;
  const hover = !s.zoneLevel && s.hoverCell >= 0 ? s.hoverCell : -1, size = E.gridAt(g, s.place).size;
  return (
    <nav class="path" data-testid="where" aria-label="위치">
      <button class="back" disabled={!v.length} title="한 단 위로 (Esc)" aria-label="한 단 위로" onClick={() => s.up()}>←</button>
      <button class={v.length ? '' : 'on'} onClick={() => s.up(0)}>전체</button>
      {v.map((c, k) => <span key={k}><i>›</i><button class={k === v.length - 1 ? 'on' : ''} onClick={() => s.up(k + 1)}>{E.coordName(E.gridAt(g, s.place, k).size, c)}</button></span>)}
      {hover >= 0 && <em>· ({(hover % size) + 1}, {Math.floor(hover / size) + 1})</em>}
    </nav>
  );
}

/** 기본 장치 카드. 자동 · 수동이 다 있는 것은 한 카드에 묶고, 모서리 ▾ 로 고른다 */
const CARDS: { id: string; kinds: BasicKind[] }[] = [
  { id: 'up', kinds: ['gen_up', 'manual_up'] }, { id: 'down', kinds: ['gen_down', 'manual_down'] }, { id: 'electron', kinds: ['gen_electron', 'manual_electron'] },
  { id: 'asm', kinds: ['assembler', 'manual_assembler'] }, { id: 'manual_storage', kinds: ['manual_storage'] }, { id: 'void_in', kinds: ['void_in'] },
  { id: 'void_out', kinds: ['void_out'] }, { id: 'storage', kinds: ['storage'] }, { id: 'star', kinds: ['star'] },
];
export interface CardView { id: string; options: Device[]; cur: Device }
/** 지금 보이는 카드. 기본은 자동(해금했으면) */
export function cards(s: Store): CardView[] {
  const g = s.game, out: CardView[] = [];
  for (const c of CARDS) {
    const options = c.kinds.filter((k) => kindUnlocked(g.levels, k)).map((kind): Device => ({ kind, rot: 0 }));
    if (options.length) out.push({ id: c.id, options, cur: options.find((o) => o.kind === s.cardPick[c.id]) ?? options[0] });
  }
  return out;
}
const same = (a: Device, b: Device | null) => !!b && a.kind === b.kind;
function choose(s: Store, c: CardView, d: Device) {
  s.cardPick[c.id] = d.kind;
  if (s.usable(d)) s.pick(d); else s.fail(E.fitFail(s.game, s.place, d) ?? 'locked');
}
/** 숫자 키: 그 카드를 든다. 이미 들고 있으면 다음 종류(자동 ↔ 수동, 단계)로 바꾼다 */
export function pressCard(s: Store, n: number) {
  const c = cards(s)[n];
  if (!c) return;
  const holding = s.tool === 'place' && c.options.findIndex((o) => same(o, s.placing));
  choose(s, c, holding !== false && holding >= 0 ? c.options[(holding + 1) % c.options.length] : c.cur);
}
export const firstCard = (s: Store) => cards(s)[0]?.cur;
const variantText = (g: Game, d: Device) => d.kind.startsWith('gen_') ? `자동 · 초당 ${num(d.kind === 'gen_electron' ? g.stats.electron_production : g.stats.quark_production)}개`
  : d.kind === 'assembler' ? '자동 · 조합법' : d.kind === 'manual_assembler' ? '수동 · 클릭' : '수동 · 클릭';

export function Palette() {
  const s = useStore(), g = s.game;
  const [tip, setTip] = useState<{ kind: BasicKind; idx: number; x: number; y: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!s.showPalette) return null;
  const stored = (Object.entries(g.void) as [Res, number][]).filter(([, v]) => v >= 0.5);
  const cost = (d: Device) => (E.isFree(g, s.place, d) ? 0 : price(d));
  return (
    <>
    <Reveal class="palette panel">
      <h3>기본 장치</h3>
      <div class="basics">
        {cards(s).map((c, i) => {
          const d = c.cur, p = cost(d), col = i % 3;
          const holding = s.tool === 'place' && c.options.some((o) => same(o, s.placing));
          return (
            <div key={c.id} class="card">
              <button class={`${holding ? 'on' : ''} ${s.usable(d) ? '' : 'off'} ${c.options.some((o) => pulse(s, o.kind)) ? 'pulse' : ''} ${p > g.energy ? 'poor' : ''}`}
                aria-label={KIND_NAME[d.kind]} data-kind={d.kind} data-card={c.id} disabled={!s.usable(d)} onClick={() => { setOpen(null); choose(s, c, d); }}
                onPointerEnter={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ kind: d.kind as BasicKind, idx: i, x: r.right, y: r.top }); }} onPointerLeave={() => setTip(null)}>
                <DeviceIcon d={d} size={42} /><em>{KIND_NAME[d.kind]}</em><span>{p ? num(p) : '무료'}</span>{i < 9 && <kbd>{i + 1}</kbd>}
              </button>
              {c.options.length > 1 && <button class={`more ${open === c.id ? 'on' : ''}`} data-expand={c.id} aria-label="다른 종류 고르기" title="다른 종류 고르기" onClick={() => { setTip(null); setOpen(open === c.id ? null : c.id); }}>▾</button>}
              {open === c.id && (
                <div class="variants" style={{ width: 'calc(200% + 5px)', left: col === 2 ? 'calc(-100% - 5px)' : '0' }}>
                  {c.options.map((o) => (
                    <button key={o.kind} class={same(o, c.cur) ? 'on' : ''} disabled={!s.usable(o)} data-variant={o.kind}
                      onClick={() => { setOpen(null); choose(s, c, o); }}>
                      <DeviceIcon d={o} size={30} /><b>{variantText(g, o)}</b><span>{cost(o) ? num(cost(o)) : '무료'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {s.zoneLevel && <small class="zone-note">구역 화면에서는 구역을 우클릭해 복사 · 판 전체 복사를 한다. 구역을 누르면 안으로 들어간다</small>}
      {s.has('void_pouch') && (
        <Reveal class="void">
          <h3>공허주머니 <small>{num(voidTotal(g))} / {num(g.stats.void_capacity)}</small></h3>
          <div class="void-list">
            {stored.length ? stored.map(([r, v]) => <span key={r} title={RES_NAME[r]}><ResIcon res={r} size={18} />{num(v)}<button title={`${RES_NAME[r]} 버리기`} aria-label={`${RES_NAME[r]} 버리기`} onClick={() => { discardVoid(g, r); s.notify(); }}>×</button></span>) : <small>비어 있다</small>}
          </div>
        </Reveal>
      )}
    </Reveal>
    {tip && <DeviceTip {...tip} />}
    </>
  );
}
/** 기본 장치에 마우스를 올리면 팔레트 오른쪽에 뜨는 설명 */
function DeviceTip({ kind, idx: i, x, y }: { kind: BasicKind; idx: number; x: number; y: number }) {
  const s = useStore(), g = s.game, d: Device = { kind, rot: 0 };
  const free = E.isFree(g, s.place, d), [first, ...rest] = deviceHelp(g, kind);
  const bad = E.fitFail(g, s.place, d), why = !E.canUse(g, d) ? '아직 해금하지 않았다' : bad ? E.FAIL_TEXT[bad] : null;
  return (
    <div class="dev-tip panel" role="tooltip" data-testid="dev-tip" style={px({ left: Math.max(x, 244) + 10, top: Math.min(y, innerHeight - 220) })}>
      <h4><DeviceIcon d={d} size={30} />{KIND_NAME[kind]}{i < 9 && <kbd>{i + 1}</kbd>}</h4>
      <p class="lead">{first}</p>
      {rest.map((t) => <p key={t}>{t}</p>)}
      <p class="price">{free ? '판에 하나도 없어서 이번 1대는 무료' : `가격 ${num(PRICE[kind])} · 철거하면 전액 환불`}</p>
      {why && <p class="bad">{why}</p>}
    </div>
  );
}
export function Toolbar() {
  const s = useStore();
  const tool = (t: Tool, name: string, key: string, go?: () => void) => <button class={s.tool === t && !s.pasting ? 'on' : ''} data-tool={t} onClick={go ?? (() => s.setTool(t))}>{name}<kbd>{key}</kbd></button>;
  return (
    <footer class="bottom">
      {s.showPalette && (
        <Reveal from="bottom" class="tools panel">
          {tool('select', s.stage >= 2 ? '선택' : '고르기', 'V')}
          {tool('place', '배치', 'B', () => { const d = s.placing ?? firstCard(s); if (d) s.pick(d); })}
          {tool('wire', '연결', 'C')}
          {s.canDemolish && tool('demolish', '철거', 'X')}
          <span class="tip">{TIPS[s.pasting ? 'paste' : s.tool]}</span>
        </Reveal>
      )}
      <div class="views panel">
        {s.showPalette && <button class={s.showWires ? 'on' : ''} onClick={() => { s.showWires = !s.showWires; s.notify(); }}>선 보기<kbd>L</kbd></button>}
        <button class={s.screen === 'tree' ? 'on' : pulse(s, 'tree')} data-open="tree" onClick={() => { s.screen = s.screen === 'tree' ? null : 'tree'; s.notify(); }}>해금 트리<kbd>T</kbd></button>
        {s.has('manual_quark_generator') && <Reveal from="bottom"><button class={s.screen === 'elements' ? 'on' : ''} data-open="elements" onClick={() => { s.screen = s.screen === 'elements' ? null : 'elements'; s.notify(); }}>도감<kbd>E</kbd></button></Reveal>}
      </div>
    </footer>
  );
}
const TIPS = {
  select: '우클릭 장치 메뉴 · 수동 생성기 · 핵자 조립기는 클릭하면 만든다 · R 회전 · Esc 닫기', place: '누르면 하나 놓고 끝 · Space 를 누른 채 누르거나 끌면 이어서 놓는다 · R 회전 · Esc 그만',
  wire: '장치에서 끌어 잇기 · 선을 누르면 끊기 · 여럿을 골라 끌면 한꺼번에', demolish: '누르거나 끌어서 철거 · 전액 환불', paste: '누른 자리에 붙여넣기 · Esc 그만',
};
