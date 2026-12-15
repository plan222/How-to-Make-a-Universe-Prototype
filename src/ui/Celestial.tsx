// 천체 화면 (UI 11장): 천체 목록, 천체 카드, 지나가는 천체, 배경 태양계 · 하늘 보기
import { useEffect, useState } from 'preact/hooks';
import { RES_NAME, type Res } from '../core/data';
import { CELESTIALS, CEL_COUNT, SUN, celNeed, sizeText } from '../core/celestial';
import { celEta, celGauges, findCel, type Game } from '../core/game';
import * as E from '../core/edit';
import { fmtTime } from '../core/format';
import { FOUND_LOCK, store, useStore } from '../app/store';
import { RES_COLOR } from '../render/colors';
import { CARD_COLOR, CEL_COLOR, CEL_PATH } from './celIcons';
import { ResIcon, num } from './bits';
import { px } from './px';

export const CelIcon = ({ k, size = 40, color, width = 1.4 }: { k: number; size?: number; color?: string; width?: number }) => (
  <svg class="cel-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? CEL_COLOR(k)} stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={CEL_PATH[CELESTIALS[k].id]} />
  </svg>
);
/** 지수만 위첨자로: 10¹⁷ */
const Pow = ({ x }: { x: number }) => <>10<sup>{Math.floor(Math.log10(x) + 1e-9)}</sup></>;
const ratioText = (k: number) => Object.entries(CELESTIALS[k].ratio).map(([r, n]) => `${RES_NAME[r as Res]}${Object.keys(CELESTIALS[k].ratio).length > 1 ? ` ${n}` : ''}`).join(' : ');
const etaText = (t: number) => (t === 0 ? '곧 완성' : Number.isFinite(t) ? `지금 속도로 약 ${fmtTime(t)}` : '들어오지 않는 재료가 있다');

/** 재료 게이지. 가장 느린 재료(남은 시간이 가장 긴 것)를 주황으로 */
export function Gauges({ g, compact = false }: { g: Game; compact?: boolean }) {
  const list = celGauges(g), left = (x: (typeof list)[number]) => (x.got >= x.need * (1 - 1e-9) ? -1 : x.rate > 0 ? (x.need - x.got) / x.rate : Infinity);
  const slow = list.length > 1 ? list.reduce((a, b) => (left(b) > left(a) ? b : a)) : null;
  return (
    <div class={`gauges ${compact ? 'compact' : ''}`}>
      {list.map((x) => {
        const full = x.got >= x.need * (1 - 1e-9), worst = slow === x && left(x) > 0;
        return (
          <div key={x.res} class={`gauge ${worst ? 'slow' : ''} ${full ? 'full' : ''}`} data-res={x.res}>
            <p><i style={{ background: RES_COLOR[x.res] }} />{RES_NAME[x.res]}{worst && <b>가장 느림</b>}{full && <em>다 참</em>}<span>{num(x.got)} / {num(x.need)} · 초당 {num(x.rate)}</span></p>
            <div class="bar"><i style={{ width: `${Math.min(100, (x.got / x.need) * 100)}%`, background: RES_COLOR[x.res] }} /></div>
          </div>
        );
      })}
    </div>
  );
}
/** 천체 조립기를 들거나, 놓였으면 그 자리로 간다 */
export function goCel(s: typeof store) {
  const g = s.game, at = findCel(g);
  if (at) { s.showCel(at.path); return; }
  const d = E.celDevice(g);
  if (!d) return;
  s.screen = null;
  s.pick(d);
  const bad = E.fitFail(g, s.place, d);
  if (bad) s.toast(placeHint(g), 'warn');
}
export const placeHint = (g: Game) => {
  const c = CELESTIALS[g.cel.k].size;
  return 'cells' in c ? `${c.cells}×${c.cells}칸 설계도는 칸에 장치를 놓는 화면(시작 판 · 1단 구역)에 놓는다` : `${c.zone}단 구역 크기 설계도는 ${c.zone + 1}단 화면의 빈 칸에 놓는다${g.stage < c.zone + 1 ? ` — 공간 확장 ${c.zone + 1} 뒤에 놓을 수 있다` : ''}`;
};

// ── 천체 목록 (J) ─────────────────────────────────────
export function CelestialScreen() {
  const s = useStore(), g = s.game, cur = g.cel.k, k = Math.min(s.celPick ?? cur, CEL_COUNT - 1), c = CELESTIALS[k];
  const done = k < cur, now = k === cur, placed = !!findCel(g);
  return (
    <section class="full cel-list" data-testid="celestials">
      <div class="gallery">
        <h2>천체 <small>{Math.min(cur, CEL_COUNT)} / {CEL_COUNT} 완성</small></h2>
        <div class="cards">
          {CELESTIALS.map((x, i) => (
            <button key={x.id} data-cel={x.id} class={`ccard ${i < cur ? 'done' : i === cur ? 'now' : 'locked'} ${i === k ? 'on' : ''}`} onClick={() => { s.celPick = i; s.notify(); }}>
              <span class="no">{i + 1}</span>{i < cur && <span class="ok">완성</span>}
              <span class="ring"><CelIcon k={i} size={44} color={i > cur ? '#56688a' : undefined} /></span>
              <b>{x.name}</b><small><Pow x={x.atoms} /> · {sizeText(i)}</small>
            </button>
          ))}
        </div>
        <p class="cel-legend">흐린 천체는 앞 천체를 만들면 차례로 열린다. 재료와 보상은 미리 볼 수 있다 · J · Esc 닫기</p>
      </div>
      <aside class="cel-detail" data-testid="cel-detail">
        <p class="head">{done ? '완성' : now ? '지금 목표' : '잠김'} · {k + 1} / {CEL_COUNT}</p>
        <div class="title"><span class="big"><CelIcon k={k} size={96} width={1.1} /></span>
          <div><h2>{c.name}</h2><p>{c.id === 'bigbang' ? '핵자' : '원자'} {num(c.atoms)} · {ratioText(k)}</p><p>조립기 크기 {sizeText(k)}{'zone' in c.size ? ' 1칸' : ''}</p></div></div>
        {now ? <><Gauges g={g} /><p class="eta">{placed ? etaText(celEta(g)) : '설계도를 아직 놓지 않았다'}</p></>
          : <div class="gauges">{(Object.entries(celNeed(k)) as [Res, number][]).map(([r, v]) => <p key={r} class="need"><ResIcon res={r} size={16} />{RES_NAME[r]} {num(v)}</p>)}</div>}
        <div class="then">
          <h4>{done ? '받은 것' : '완성하면'}</h4>
          <p><span class="tag">보상</span>{c.reward}</p>
          {k + 1 < CEL_COUNT && <p><span class="tag">다음</span>{CELESTIALS[k + 1].name} · {Object.keys(CELESTIALS[k + 1].ratio).map((r) => RES_NAME[r as Res]).join(' · ')} {num(CELESTIALS[k + 1].atoms)} · {sizeText(k + 1)} 크기</p>}
        </div>
        {now && s.has('celestial_assembler') && <button class="primary go" data-act="cel-go" disabled={!placed && !E.celDevice(g)} onClick={() => goCel(s)}>{placed ? '판에서 조립기 보기' : '설계도 들기'}</button>}
        {done && <button class="go" onClick={() => { s.celCards = [k, ...s.celCards]; s.celCardAt = performance.now() - FOUND_LOCK; s.screen = null; s.notify(); }}>카드 다시 보기</button>}
      </aside>
    </section>
  );
}

// ── 천체 카드 (완성하면) ──────────────────────────────
export function CelCard() {
  const s = useStore();
  useEffect(() => {
    const t = setTimeout(() => s.notify(), FOUND_LOCK + 20);
    return () => clearTimeout(t);
  }, [s.celCards[0]]);
  if (!s.celCards.length || s.screen === 'ending') return null;
  const k = s.celCards[0], c = CELESTIALS[k], next = k + 1 < CEL_COUNT ? CELESTIALS[k + 1] : null, big = 'zone' in c.size;
  const chips = (Object.entries(celNeed(k)) as [Res, number][]);
  const body = (
    <>
      <p class="kicker"><i />천체 완성<span>{k + 1} / {CEL_COUNT}</span></p>
      <h2>{c.name}</h2>
      <p class="sub">{c.mass} · {c.id === 'bigbang' ? '핵자' : '원자'} {num(c.atoms)} 개</p>
      <p class="desc">{c.desc}</p>
      <p class="seen">인류의 관측 · {c.seen}</p>
      <div class="got"><h4>얻은 것</h4><p><span class="tag">영구</span>{c.reward}</p>{next && <p><span class="tag">다음</span>{next.name} · {Object.keys(next.ratio).map((r) => RES_NAME[r as Res]).join(' · ')} {num(next.atoms)} · 조립기 크기 {sizeText(k + 1)} — 설계도가 팔레트에 나타났다</p>}</div>
      <div class="acts"><button class="primary" data-act="cel-continue" onClick={() => s.closeCard()}>계속<kbd>Enter</kbd></button><button onClick={() => s.closeCard(true)}>천체 목록<kbd>J</kbd></button></div>
    </>
  );
  if (big) return (
    <div class="cel-sky" data-testid="cel-card" style={{ '--c': CARD_COLOR }}>
      <svg class="orbit" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true"><ellipse cx="560" cy="320" rx="420" ry="150" /></svg>
      <span class="hero"><CelIcon k={k} size={150} width={0.9} /></span>
      <div class="text">{body}</div>
    </div>
  );
  return (
    <div class="shade found-shade" data-testid="cel-card">
      <div class="found cel-card panel" style={{ '--c': CARD_COLOR }}>
        <div class="pic"><span class="disc"><CelIcon k={k} size={200} width={0.9} /></span><div class="chips">{chips.map(([r, v]) => <span key={r} style={{ '--c': RES_COLOR[r] }}>{RES_NAME[r]} {num(v)}</span>)}</div></div>
        <div class="txt">{body}</div>
      </div>
    </div>
  );
}

// ── 지나가는 천체 (UI 11.8) ───────────────────────────
export function SkyLayer() {
  const s = useStore(), g = s.game, [, tick] = useState(0);
  useEffect(() => { let raf = 0; const f = () => { raf = requestAnimationFrame(f); if (g.sky.objs.length || s.caught.length) tick((x) => x + 1); }; raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf); }, []);
  const W = innerWidth, H = innerHeight, now = performance.now();
  return (
    <div class="sky-layer">
      {g.sky.objs.map((o) => {
        // 오른쪽 위에서 들어와 자리를 잡는다. 혜성은 천천히 지나간다
        const enter = Math.min(1, o.age / 0.7), e = 1 - (1 - enter) ** 3, fade = Math.min(1, (o.life - o.age) / 0.6);
        const tx = o.x * W, ty = o.y * H;
        const x = o.kind === 'comet' ? tx - (o.age / o.life) * W * 0.22 : W + 60 + (tx - W - 60) * e, y = o.kind === 'comet' ? ty + (o.age / o.life) * H * 0.18 : -60 + (ty + 60) * e;
        return (
          <button key={o.id} class={`passing ${o.kind}`} data-sky={o.kind} style={{ ...px({ left: x, top: y }), opacity: fade }} aria-label={o.kind === 'star' ? '별똥별 받기' : '혜성 누르기'}
            onPointerDown={(ev) => { ev.stopPropagation(); s.catchSky(o.id, x, y); }}>
            <i class="tail" /><i class="head" /><span>{o.kind === 'star' ? '별똥별 — 눌러서 받기' : '핼리 혜성 — 누르면 가속'}</span>
          </button>
        );
      })}
      {s.caught.filter((c) => now - c.born < 2400).map((c) => (
        <div key={c.id} class={`caught panel ${c.kind}`} style={px({ left: Math.min(c.x, W - 340), top: Math.max(80, c.y - 120) })}>{c.lines.map((t, i) => (i ? <p key={i}>{t}</p> : <b key={i}>{t}</b>))}</div>
      ))}
    </div>
  );
}

// ── 배경: 불 꺼진 태양계 (UI 11.9) ─────────────────────
/** 만든 천체가 걸리는 자리. 작은 것은 빛 · 먼지로 흩어지고 베누부터는 궤도 위 */
const SPOTS: [number, number][] = [[0.18, 0.22], [0.3, 0.12], [0.12, 0.62], [0.42, 0.82], [0.62, 0.9], [0.9, 0.2], [0.94, 0.75],
  [0.58, 0.62], [0.97, 0.47], [0.69, 0.71], [0.78, 0.39], [0.84, 0.66], [0.66, 0.36]];
export function Backdrop() {
  const s = useStore(), g = s.game, done = Math.min(g.cel.k, CEL_COUNT), sun = g.cel.k > SUN, [tip, setTip] = useState<number | null>(null);
  const cx = 0.8, cy = 0.58;
  return (
    <div class={`backdrop ${s.sky ? 'open' : ''} ${sun ? 'lit' : ''}`} aria-hidden={!s.sky}>
      <svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid slice">
        {[[90, 34], [150, 56], [215, 80], [300, 112]].map(([rx, ry]) => <ellipse key={rx} class="orbit" cx={cx * 1000} cy={cy * 600} rx={rx} ry={ry} />)}
        <circle class={`sun-spot ${sun ? 'on' : ''}`} cx={cx * 1000} cy={cy * 600} r={sun ? 16 : 11} />
      </svg>
      {CELESTIALS.slice(0, SUN).map((c, i) => i < done && (
        <button key={c.id} class={`hung ${i >= 7 ? 'body' : 'haze'}`} tabIndex={s.sky ? 0 : -1} style={{ left: `${SPOTS[i][0] * 100}%`, top: `${SPOTS[i][1] * 100}%` }}
          onPointerEnter={() => setTip(i)} onPointerLeave={() => setTip(null)}
          onClick={() => { if (s.sky) { s.celCards = [i, ...s.celCards]; s.celCardAt = performance.now() - FOUND_LOCK; s.notify(); } }}>
          <CelIcon k={i} size={i >= 7 ? 46 : 30} width={1.1} />
          {s.sky && tip === i && <span class="tip">{c.name} · {i + 1}번째</span>}
        </button>
      ))}
      {s.sky && <p class="sky-back">H 돌아가기</p>}
    </div>
  );
}
