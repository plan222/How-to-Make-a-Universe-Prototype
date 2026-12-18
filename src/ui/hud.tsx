import { useState } from 'preact/hooks';
import { KIND_NAME, PRICE, RES_NAME, type BasicKind, type Res } from '../core/data';
import { starPercent } from '../core/analysis';
import { price, type Device } from '../core/design';
import * as E from '../core/edit';
import { fmtPct, fmtTime } from '../core/format';
import { eul, recipeLine } from '../core/discoveries';
import { celBlock, celEta, celGauges, celJam, celSplit, cometMult, handPickHint, nodeState, discardVoid, findCel, have, income, madeRate, nextGoal, owned, voidTotal, type Game } from '../core/game';
import { CELESTIALS, CEL_COUNT, SUN, sizeText } from '../core/celestial';
import { CelIcon, goCel, placeHint } from './Celestial';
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
export const pulse = (s: Store, key: string) => (guide(s)?.ui?.includes(key) || s.treeFocus === key ? 'pulse' : '');

/** 다음 목표가 지금 천체일 때 (UI 11.2): 아이콘 · 이름 · 재료마다 막대와 % · 남은 시간 */
/** 천체 목표의 남은 시간 줄. 막혔으면 왜 막혔는지 (PRD 11, UI 11.2) */
function celWait(s: Store, g: Game): string {
  const at = findCel(g);
  if (!at) return '설계도를 놓으세요';
  const eta = celEta(g), manual = !s.has('auto_generators');
  if (eta === 0) return '곧 완성';
  const ga = (w: string) => (eul(w) === '을' ? '이' : '가');
  // 핵자 하나만 남았는데 핵자 조립기가 자동이면 고르라고 덧붙인다
  const hint = manual ? handPickHint(g) : null, pick = hint ? `핵자 조립기를 ${RES_NAME[hint]}${eul(RES_NAME[hint]) === '을' ? '으로' : '로'}` : '';
  // 천체 조립기로 보내는 장치가 보관함에도 이어져 있으면 출력이 나뉜다
  // 무엇을 하면 되는지까지: 판에서 그 선이 빛난다
  const split = celSplit(g) ? '보관함으로도 나뉜다 — 빛나는 보관함 선을 우클릭해 끊기' : '';
  // 손 생성기가 가득 차 밀렸으면 받는 조립기에 모자란 재료를 알린다
  const j = manual ? celJam(g) : null, jam = j ? `${RES_NAME[j.res]}${ga(RES_NAME[j.res])} 밀렸다 — ${RES_NAME[j.lack]}${ga(RES_NAME[j.lack])} 모자라다` : '';
  const join = (...xs: string[]) => xs.filter(Boolean).join(' · ');
  if (Number.isFinite(eta)) {
    // 손으로 모으는 구간: 30분이 넘으면 자동화를 권하고, 1시간이 넘으면 시간은 감춘다 (평균이 흔들린다)
    const long = manual && eta > 1800 ? '손으로는 오래 걸린다 — 자동 생성기 · 공간 확장' : '';
    return join(manual && eta > 3600 ? '' : `남은 약 ${fmtTime(eta)}`, split, jam, long, pick);
  }
  const b = celBlock(g);
  if (!b) return '재료가 들어오지 않는다';
  const name = RES_NAME[b.res];
  if (b.why === 'locked') return `${name} 필요 — ‘${NODE[b.node!].name}’ 해금`;
  if (b.why === 'none') return `${name}${eul(name)} 만드는 곳이 없다 — ${recipeLine(b.res)}`;
  // 어딘가에서 만들지만 들어오지 않는다: 천체 조립기에 이은 선이 없으면 잇기, 이었으면 손으로 모으는 중
  const linked = at.path.length > 0 || g.main.wires.some((w) => w.to === at.cell);
  return join(`${name}${ga(name)} 들어오지 않는다${!linked ? ' — 천체 조립기에 잇기' : manual ? ' — 생성기를 눌러 모으기' : ''}`, split, jam, pick);
}
/** 천체가 목표일 때도 놓치지 않게: 지금 살 수 있는 큰 해금 하나 (공간 확장 · 자동 장치 · 장치 한도) */
function bigBuy(g: Game): string | null {
  const list = [`expand_${g.stage + 1}`, 'board_widen', 'device_limit', 'device_limit_2', 'auto_generators', 'assembler', 'device_limit_3'];
  return list.find((id) => NODE[id] && nodeState(g, id) === 'ready') ?? null;
}
function CelGoal({ g }: { g: Game }) {
  const s = useStore(), k = g.cel.k;
  return (
    <>
      <CelIcon k={k} size={30} />
      <b>{CELESTIALS[k].name}</b>
      <span class="mats">{celGauges(g).map((x) => <span key={x.res} title={RES_NAME[x.res]}><ResIcon res={x.res} size={14} /><i class="mini"><i style={{ width: `${Math.min(100, (x.got / x.need) * 100)}%` }} /></i>{fmtPct(x.got / x.need)}</span>)}</span>
      <span class="wait" data-testid="cel-wait">{celWait(s, g)}</span>
    </>
  );
}
export function TopBar() {
  const s = useStore(), g = s.game, goal = nextGoal(g);
  const cost = goal ? nextCost(g.levels, NODE[goal]) : null;
  const rate = income(g), needE = cost?.find((c) => c.res === 'energy')?.amount ?? 0;
  const wait = needE <= g.energy ? 0 : rate > 0 ? (needE - g.energy) / rate : Infinity;
  // 수입이 0 으로 보이면 시간을 감춘다. 손으로 모으는 구간은 클릭을 멈추면 평균이 0 에 가까워져 1시간이 넘는 값이 나오므로 그것도 감춘다
  const manual = !s.has('auto_generators'), idle = num(rate) === '0' || !Number.isFinite(wait) || (manual && wait > 3600);
  const waitText = wait === 0 ? (cost?.every((c) => have(g, c.res) >= c.amount) ? '지금 살 수 있음' : '재료가 모자람') : idle ? (!manual ? '수입 없음' : s.has('manual_quark_generator') ? '생성기를 눌러 모으기' : '쿼크를 조립해 모으기') : `약 ${fmtTime(wait)}`;
  // 천체 조립기를 산 뒤에는 지금 천체가 다음 목표다. 트리에서 노드를 고정하면 그 노드가 먼저 (UI 11.2)
  const cel = s.has('celestial_assembler') && !g.pinned && g.cel.k < CEL_COUNT;
  const boost = g.sky.boost > 0, suns = owned(g, 'sun'), big = cel ? bigBuy(g) : null;
  return (
    <header class="top panel">
      <div class="stat energy" data-testid="energy"><ResIcon res="energy" size={30} /><div><b>{num(g.energy)}</b><small>+{num(rate)}/초</small></div></div>
      {s.has('auto_generators') && <Reveal from="top" class="stat"><ResIcon res="hydrogen" size={30} /><div><b>{num(madeRate(g, 'hydrogen'))}/초</b><small>수소</small></div></Reveal>}
      {s.stage >= 2 && <Reveal from="top" class="stat where"><Where /></Reveal>}
      <button class={`goal ${cel ? 'cel' : ''} ${!cel && cost?.every((c) => have(g, c.res) >= c.amount) && goal ? 'ready' : ''}`} data-testid="goal" onClick={() => { const b = cel && findCel(g) ? celBlock(g) : null; if (b?.why === 'locked') { s.screen = 'tree'; s.treeFocus = b.node!; } else s.screen = cel ? 'cel' : 'tree'; s.celPick = null; s.notify(); }}>
        <small>{g.pinned ? '고정한 목표' : '다음 목표'}</small>
        {cel ? <CelGoal g={g} /> : goal && cost ? <><b>{NODE[goal].name}{NODE[goal].maxLevel > 1 ? ` Lv.${levelOf(g.levels, goal) + 1}` : ''}</b><Cost list={cost.map((c) => ({ ...c, have: have(g, c.res) }))} /><span class="wait">{waitText}</span></> : <b>모두 해금했다</b>}
        {boost && <span class="comet-pill" data-testid="comet-boost">혜성 가속 ×{cometMult(g)} · {Math.ceil(g.sky.boost)}초 남음<i style={{ width: `${(g.sky.boost / g.stats.comet_time) * 100}%` }} /></span>}
      </button>
      {cel && big && <button class="buy-chip" data-testid="buy-chip" onClick={() => { s.screen = 'tree'; s.treeFocus = big; s.notify(); }}>{NODE[big].name} 살 수 있음</button>}
      {g.cel.k === SUN && findCel(g) && <Reveal from="top" class="stat sun"><button onClick={() => { s.screen = 'sun'; s.notify(); }}><i class="sun-dot" /><div><b>태양의 {fmtPct(starPercent(g.cel.got.hydrogen ?? 0) / 100)}</b><small>태양 설계도</small></div></button></Reveal>}
      {g.stats.sun_recipe > 0 && <Reveal from="top" class="stat sun"><i class="sun-dot" /><div><b>태양 {num(suns)}</b><small>만든 태양</small></div></Reveal>}
      {g.celAt.length > 0 && <button class="sky-btn" title="하늘 보기 (H)" aria-label="하늘 보기" data-act="sky" onClick={() => { s.sky = true; s.notify(); }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><ellipse cx="12" cy="13" rx="9.5" ry="4" /><circle cx="12" cy="13" r="2.4" /><circle cx="19" cy="6" r="1.2" /></svg></button>}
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
  { id: 'void_out', kinds: ['void_out'] }, { id: 'storage', kinds: ['storage'] },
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
  if (s.usable(d)) s.pick(d); else s.fail(E.fitFail(s.game, s.place, d) ?? (s.limitFull(d) ? 'limit' : 'locked'));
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

/** 이 화면의 장치 한도: `장치 18 / 24`. 다 차면 붉게 (PRD 4.1) */
function LimitCount() {
  const s = useStore(), n = E.limitedCount(E.gridAt(s.game, s.place)), max = E.deviceLimit(s.game, s.place);
  return <small class={`limit ${n >= max ? 'maxed' : ''}`} data-testid="limit" title="생성기 · 조립기 수. 물류 장치와 천체 조립기는 세지 않는다">장치 {n} / {max}</small>;
}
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
      {s.has('celestial_assembler') && g.cel.k < CEL_COUNT && <Blueprint />}
      <h3>기본 장치{!s.zoneLevel && <LimitCount />}</h3>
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
      {g.stats.drawer > 0 && <DrawerList />}
      {s.has('void_pouch') && (
        <Reveal class="void">
          <h3>공허주머니 <small>{num(voidTotal(g))}{g.stats.void_free ? ' · 상한 없음' : ` / ${num(g.stats.void_capacity)}`}</small></h3>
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
  const bad = E.fitFail(g, s.place, d) ?? E.buyFail(g, s.place, d), why = !E.canUse(g, d) ? '아직 해금하지 않았다' : bad ? E.FAIL_TEXT[bad] : null;
  return (
    <div class="dev-tip panel" role="tooltip" data-testid="dev-tip" style={px({ left: Math.max(x, 244) + 10, top: Math.min(y, innerHeight - 220) })}>
      <h4><DeviceIcon d={d} size={30} />{KIND_NAME[kind]}{i < 9 && <kbd>{i + 1}</kbd>}</h4>
      <p class="lead">{first}</p>
      {rest.map((t) => <p key={t}>{t}</p>)}
      <p class="price">{free ? '이번 1대는 무료' : `가격 ${num(PRICE[kind])} · 철거하면 전액 환불`}</p>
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
          {s.canDemolish && tool('demolish', '철거', 'X')}
          <span class="tip">{s.pasting ? TIPS.paste : s.tool === 'select' && s.zoneLevel ? TIPS.zone : TIPS[s.tool]}</span>
        </Reveal>
      )}
      <div class="views panel">
        {s.showPalette && <button class={s.showWires ? 'on' : ''} onClick={() => { s.showWires = !s.showWires; s.notify(); }}>선 보기<kbd>L</kbd></button>}
        {s.showPalette && <button class={s.showRates ? 'on' : ''} data-testid="rates-toggle" onClick={() => { s.showRates = !s.showRates; s.notify(); }}>생산량 보기<kbd>P</kbd></button>}
        <button class={s.screen === 'tree' ? 'on' : pulse(s, 'tree')} data-open="tree" onClick={() => { s.screen = s.screen === 'tree' ? null : 'tree'; s.notify(); }}>해금 트리<kbd>T</kbd></button>
        {s.has('celestial_assembler') && <Reveal from="bottom"><button class={s.screen === 'cel' ? 'on' : ''} data-open="cel" onClick={() => { s.screen = s.screen === 'cel' ? null : 'cel'; s.celPick = null; s.notify(); }}>천체<kbd>J</kbd></button></Reveal>}
        {s.has('manual_quark_generator') && <Reveal from="bottom"><button class={s.screen === 'elements' ? 'on' : ''} data-open="elements" onClick={() => { s.screen = s.screen === 'elements' ? null : 'elements'; s.notify(); }}>도감<kbd>E</kbd></button></Reveal>}
      </div>
    </footer>
  );
}
const TIPS = {
  select: '장치에 올려 포트를 끌어 잇기 · 선 우클릭 끊기 · 우클릭 장치 메뉴 · R 회전 · Esc 닫기', place: '누르면 하나 놓고 끝 · Space 를 누른 채 누르거나 끌면 이어서 놓는다 · R 회전 · Esc 그만',
  zone: '구역에 올려 포트를 끌어 잇기 · 우클릭 구역 메뉴 · 구역을 누르면 들어간다 · Esc 닫기',
  demolish: '누르거나 끌어서 철거 · 전액 환불', paste: '누른 자리에 붙여넣기 · Esc 그만',
};

/** 팔레트 맨 위 천체 설계도 카드 (UI 11.2). 판에 놓였으면 흐리게 `놓임` */
function Blueprint() {
  const s = useStore(), g = s.game, k = g.cel.k, placed = !!findCel(g), d = E.celDevice(g);
  const holding = s.tool === 'place' && s.placing?.kind === 'celestial', fits = !!d && !E.fitFail(g, s.place, d);
  return (
    <Reveal class="blueprint-wrap">
      <button class={`blueprint ${holding ? 'on' : ''} ${placed ? 'placed' : ''} ${fits ? '' : 'off'}`} data-card="celestial" onClick={() => (placed ? goCel(s) : d && (fits ? s.pick(d) : s.toast(placeHint(g), 'warn')))}>
        <span class="slot"><CelIcon k={k} size={36} /></span>
        <span><small>천체 설계도 · {k + 1} / {CEL_COUNT}</small><b>{CELESTIALS[k].name}</b><em>크기 {sizeText(k)} · 무료</em></span>
        {holding ? <i class="badge">드는 중</i> : placed && <i class="badge">놓임</i>}
      </button>
    </Reveal>
  );
}
/** 설계 서랍 (우주 먼지 보상): 넣어 둔 구역 설계를 같은 단의 구역 칸에 붙인다 */
function DrawerList() {
  const s = useStore(), g = s.game, tier = E.tierAt(g, s.place) - 1;
  return (
    <div class="drawer">
      <h3>설계 서랍 <small>{g.drawer.length}</small></h3>
      {g.drawer.length ? g.drawer.map((x, i) => {
        const ok = s.zoneLevel && x.design.tier === tier;
        return (
          <div key={i} class="drawer-row">
            <button disabled={!ok} title={ok ? '눌러서 구역 칸에 붙이기' : `${x.design.tier + 1}단 화면에서 붙인다`} onClick={() => s.setMode({ kind: 'zone', src: { kind: 'zone', rot: 0, design: x.design, name: x.name }, from: -1 })}>
              <b>{x.name}</b><small>{x.design.tier}단 · {num(price({ kind: 'zone', rot: 0, design: x.design }))}</small>
            </button>
            <button class="x" aria-label={`${x.name} 서랍에서 빼기`} title="서랍에서 빼기" onClick={() => { g.drawer = g.drawer.filter((_, j) => j !== i); s.notify(); }}>×</button>
          </div>
        );
      }) : <small>구역 팝업의 `서랍에 넣기` 로 설계를 넣는다</small>}
    </div>
  );
}
