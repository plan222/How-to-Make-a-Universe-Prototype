import { useMemo, useState } from 'preact/hooks';
import { BASIC_KINDS, KIND_NAME, MAX_TIER, PRICE, RES_NAME, type BasicKind, type Res } from '../core/data';
import { starPercent } from '../core/analysis';
import { price, type Device } from '../core/design';
import * as E from '../core/edit';
import { fmtTime } from '../core/format';
import { analysisOf, bestStar, discardVoid, have, income, madeRate, nextGoal, voidTotal, type Game } from '../core/game';
import { NODE, kindUnlocked, levelOf, nextCost } from '../core/tree';
import { useStore, type Store, type Tool } from '../app/store';
import { guide } from './guide';
import { deviceHelp } from './help';
import { px } from './px';
import { Cost, DeviceIcon, ResIcon, Reveal, num } from './bits';

/** 지금 할 일 한 줄. 튜토리얼은 이것과 강조로 대신한다 (UI U4) */
export function GuideBar() {
  const s = useStore(), t = s.mode?.kind === 'link' && !guide(s) ? '받을 장치를 누르면 이어진다 · Esc 취소'
    : s.mode?.kind === 'move' ? '옮길 빈 칸을 누르기 · Esc 취소' : guide(s)?.text;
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
      {s.tier > 0 && <Reveal from="top" class="stat"><div><b>{s.tier} / {MAX_TIER}</b><small>공간 왜곡</small></div></Reveal>}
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

export const basicDevices = (g: Game): Device[] => BASIC_KINDS.filter((k) => kindUnlocked(g.levels, k)).map((kind) => ({ kind, rot: 0 }));

export function Palette() {
  const s = useStore(), g = s.game;
  if (!s.showPalette) return null;
  const stored = (Object.entries(g.void) as [Res, number][]).filter(([, v]) => v >= 0.5);
  const [tip, setTip] = useState<{ kind: BasicKind; idx: number; x: number; y: number } | null>(null);
  return (
    <>
    <Reveal class="palette panel">
      <h3>기본 장치</h3>
      <div class="basics">
        {basicDevices(g).map((d, i) => {
          const free = E.isFree(g, s.place, d), p = free || !E.isReal(s.place) ? 0 : PRICE[d.kind as BasicKind];
          return (
            <button key={d.kind} class={`${s.tool === 'place' && s.placing?.kind === d.kind ? 'on' : ''} ${s.usable(d) ? '' : 'off'} ${pulse(s, d.kind)} ${p > g.energy ? 'poor' : ''}`}
              aria-label={KIND_NAME[d.kind]} data-kind={d.kind} disabled={!s.usable(d)} onClick={() => s.pick(d)}
              onPointerEnter={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ kind: d.kind as BasicKind, idx: i, x: r.right, y: r.top }); }} onPointerLeave={() => setTip(null)}>
              <DeviceIcon d={d} size={42} /><em>{KIND_NAME[d.kind]}</em><span>{p ? num(p) : '무료'}</span>{i < 9 && <kbd>{i + 1}</kbd>}
            </button>
          );
        })}
      </div>
      {s.tier > 0 && <Reveal class="mine"><h3>내 청사진</h3><Blueprints /><Blank /></Reveal>}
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
  const why = !E.canUse(g, d) ? '아직 해금하지 않았다' : !s.usable(d) ? '공간 왜곡 장치 안에는 넣을 수 없다' : null;
  return (
    <div class="dev-tip panel" role="tooltip" data-testid="dev-tip" style={px({ left: Math.max(x, 244) + 10, top: Math.min(y, innerHeight - 220) })}>
      <h4><DeviceIcon d={d} size={30} />{KIND_NAME[kind]}{i < 9 && <kbd>{i + 1}</kbd>}</h4>
      <p class="lead">{first}</p>
      {rest.map((t) => <p key={t}>{t}</p>)}
      <p class="price">{free && E.isReal(s.place) ? '판에 하나도 없어서 이번 1대는 무료' : `가격 ${num(PRICE[kind])} · 철거하면 전액 환불`}</p>
      {why && <p class="bad">{why}</p>}
    </div>
  );
}
function Blueprints() {
  const s = useStore(), g = s.game;
  // 놓인 수는 판이나 청사진이 바뀔 때만 다시 센다
  const counts = useMemo(() => new Map(g.blueprints.map((b) => [b.id, E.countPlaced(g, b.id)])), [g.main, g.blueprints.map((b) => b.design).reduce((a, d) => a + JSON.stringify([d.tier, price({ kind: 'warp', rot: 0, design: d })]), ''), g.blueprints.length, s.open, s.dialog]);
  return (
    <div class="bps">
      {!g.blueprints.length && <small class="empty">공간 왜곡 장치를 편집하고 청사진으로 저장하면 여기에 모인다</small>}
      {g.blueprints.map((b) => {
        const d = E.bpDevice(b), a = analysisOf(g, b.design), out = a.modes.reduce((x, m) => x + m.out, 0), old = counts.get(b.id)?.old ?? 0;
        const ok = s.usable(d), editing = s.open && s.open.root !== 'main' && s.open.root.bp === b.id;
        return (
          <div key={b.id} class={`bp ${s.placing?.bp === b.id ? 'on' : ''} ${ok ? '' : 'off'} ${editing ? 'editing' : ''}`}>
            <button class="pick" disabled={!ok} onClick={() => s.pick(d)} title={`설치 비용 ${num(price(d))}`}>
              <DeviceIcon d={d} out={a.outRes} size={38} />
              <span><b>{b.name}</b><small>{b.design.tier}단계{a.outRes && out < 1e60 ? ` · ${num(out)}/초` : ''}</small><small class={price(d) > g.energy ? 'lack' : ''}>비용 {num(price(d))}</small></span>
            </button>
            <div class="bp-act">
              <button onClick={() => s.openBlueprint(b.id)}>편집</button>
              {old > 0 && <button class="old" onClick={() => { s.askReplace([b.id]); s.notify(); }}>구버전 {num(old)}</button>}
              <button title="청사진 삭제" aria-label="청사진 삭제" onClick={() => { s.dialog = { title: `“${b.name}” 청사진을 지울까요?`, body: '이미 놓은 장치는 그대로 남습니다.', ok: '지우기', cancel: '취소', danger: true, onOk: () => { s.closeAll(); E.deleteBlueprint(g, b.id); s.setTool('select'); } }; s.notify(); }}>×</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
function Blank() {
  const s = useStore(), tiers = Array.from({ length: s.tier }, (_, i) => i + 1);
  const cur = s.placing?.kind === 'warp' && !s.placing.bp ? s.placing.design!.tier : 0;
  return (
    <div class="blank">
      <span>+ 빈 공간 왜곡 장치</span>
      <div>{tiers.map((t) => { const d = E.blankWarp(s.game, t); return <button key={t} class={cur === t ? 'on' : ''} disabled={!s.usable(d)} title={`${t}단계 · 비용 ${t * 100}`} data-tier={t} onClick={() => s.pick(d)}>{t}</button>; })}</div>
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
          {tool('select', s.tier > 0 ? '선택' : '고르기', 'V')}
          {tool('place', '배치', 'B', () => s.pick(s.placing ?? basicDevices(s.game)[0]))}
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
  select: '우클릭 장치 메뉴 · 수동 생성기 · 핵자 조립기는 클릭하면 만든다 · R 회전 · Esc 닫기', place: '끌면 이어서 놓는다 · R 회전 · Esc 그만',
  wire: '장치에서 끌어 잇기 · 선을 누르면 끊기 · 여럿을 골라 끌면 한꺼번에', demolish: '누르거나 끌어서 철거 · 전액 환불', paste: '누른 자리에 붙여넣기 · Esc 그만',
};
