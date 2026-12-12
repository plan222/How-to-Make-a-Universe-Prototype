import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ELEMENTS, MAKE_ENERGY, RECIPES, energyOf, RES_NAME, STAR_GOAL, SYMBOL, chainEnergy, type Element, type Res } from '../core/data';
import { starPercent } from '../core/analysis';
import { fmtTime, type Notation } from '../core/format';
import { analysisOf, madeRate, owned } from '../core/game';
import { fits, price } from '../core/design';
import * as E from '../core/edit';
import { NODES, levelOf, recipeUnlocked } from '../core/tree';
import { store, useStore } from '../app/store';
import { RES_COLOR } from '../render/colors';
import { isMade } from '../core/discoveries';
import { recipeText } from './Popup';
import { DeviceIcon, ResIcon, num } from './bits';
import { px } from './px';

// ── 원소 · 도감 (UI 8장) ─────────────────────────────
const SPOT: Record<Element, [number, number]> = {
  hydrogen: [1, 1], helium: [18, 1], lithium: [1, 2], beryllium: [2, 2], boron: [13, 2], carbon: [14, 2], nitrogen: [15, 2], oxygen: [16, 2], neon: [18, 2],
  magnesium: [2, 3], silicon: [14, 3], sulfur: [16, 3], argon: [18, 3], calcium: [2, 4], titanium: [4, 4], chromium: [6, 4], iron: [8, 4],
};
const PARTICLES: Res[] = ['up_quark', 'down_quark', 'electron', 'proton', 'neutron'];
/** 입자는 맨 윗줄에 두고, 주기율표는 한 줄 아래부터 그린다 (빈 줄은 6줄까지만) */
const PART_ROW = 1, TOP = 1;
const BLANKS: [number, number][] = [];
for (let y = 1; y <= 6; y++) for (let x = 1; x <= 18; x++) {
  const real = y === 1 ? x === 1 || x === 18 : y <= 3 ? x <= 2 || x >= 13 : true;
  if (real && !Object.values(SPOT).some(([a, b]) => a === x && b === y)) BLANKS.push([x, y + TOP]);
}
/** 이 원소를 쓰는, 아직 사지 않은 가장 가까운 업그레이드 */
function nextUse(r: Res) {
  let best: { name: string; amount: number; energy: number } | null = null;
  for (const n of NODES) {
    const c = n.cost.find((x) => x.resource === r), lv = levelOf(store.game.levels, n.id);
    if (!c) continue;
    const i = c.values.findIndex((v, k) => k >= lv && v > 0);
    const energy = n.cost.find((x) => x.resource === 'energy')?.values[i] ?? 0;
    if (i >= 0 && (!best || energy < best.energy)) best = { name: `${n.name}${n.maxLevel > 1 ? ` Lv.${i + 1}` : ''}`, amount: c.values[i], energy };
  }
  return best;
}
/** 이 화면에서 이미 본 원소. 그 뒤에 등록된 것만 켜지는 연출을 한다 */
const seen = new Set<string>(store.game.registered);
/** 칸에 쓰는 만들 때 에너지. 쿼크 · 전자는 0 */
const Energy = ({ r }: { r: Res }) => <em class="en"><ResIcon res="energy" size={11} />+{num(energyOf(store.game.stats, r))}</em>;
export function ElementsScreen() {
  useEffect(() => () => store.game.registered.forEach((r) => seen.add(r)), []);
  const s = useStore(), g = s.game, [hover, setHover] = useState<Res>(s.codexFocus ?? 'hydrogen');
  // 발견 카드의 "도감에서 보기" 로 왔으면 그 칸을 가리킨다
  useEffect(() => { if (s.codexFocus) { setHover(s.codexFocus); s.codexFocus = null; } }, [s.codexFocus]);
  /** 발견한 핵자 · 원소는 누르면 첫 발견 카드를 다시 본다 */
  const replay = (r: Res) => { if (isMade(r) && g.registered.includes(r)) s.showFound(r, true); };
  const use = nextUse(hover), uses = [...PARTICLES, ...ELEMENTS].filter((r) => r !== hover && RECIPES[r]?.[hover]);
  const made = energyOf(g.stats, hover), chain = chainEnergy(hover, g.stats), raw = !RECIPES[hover], boost = made / (MAKE_ENERGY[hover] || 1);
  return (
    <section class="full elements" data-testid="elements">
      <div class="ptable">
        {BLANKS.map(([x, y]) => <i key={`${x},${y}`} style={{ gridColumn: x, gridRow: y }} />)}
        {ELEMENTS.map((r) => {
          const known = g.registered.includes(r), open = recipeUnlocked(g.levels, r);
          return (
            <button key={r} data-element={r} class={`el ${known ? 'known' : ''} ${known && !seen.has(r) ? 'fresh' : ''} ${r === 'nitrogen' ? 'side' : ''} ${hover === r ? 'on' : ''}`} style={{ gridColumn: SPOT[r][0], gridRow: SPOT[r][1] + TOP, '--c': RES_COLOR[r] }} onPointerEnter={() => setHover(r)} onFocus={() => setHover(r)} onClick={() => replay(r)}>
              <b>{SYMBOL[r]}</b>
              {known ? <><span>{num(owned(g, r))}</span><small>{num(madeRate(g, r))}/초</small></> : <><small class="rc">{recipeText(r)}</small>{!open && <span class="lock" aria-label="잠김"><svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M4 7V5a4 4 0 0 1 8 0v2h1v8H3V7zm2 0h4V5a2 2 0 0 0-4 0z" /></svg></span>}</>}
              <Energy r={r} />
            </button>
          );
        })}
        <div class="detail" style={{ '--c': RES_COLOR[hover] }}>
          <h2>{SYMBOL[hover]} <span>{RES_NAME[hover]}</span></h2>
          <p class="energy"><ResIcon res="energy" size={18} />{raw ? <>만들 때 에너지가 생기지 않는다 — 조립되어야 에너지가 된다</> : <>만들 때 <b>+{num(made)}</b>{boost > 1 && <> (×{num(boost)})</>}{chain > made && <> · 쿼크 · 전자부터 모두 <b>+{num(chain)}</b></>}</>}</p>
          {!raw && <p>조합법 <b>{recipeText(hover)}</b>{!recipeUnlocked(g.levels, hover) && ' (미해금)'}</p>}
          <p>보유 <b>{num(owned(g, hover))}</b> · 생산 <b>{num(madeRate(g, hover))}/초</b></p>
          <p>{use ? <>다음 쓰임 <b>{use.name}</b> — {num(use.amount)}개 필요</> : hover === 'hydrogen' ? <>쓰임 <b>태양</b> — {num(STAR_GOAL)}개</> : '남은 업그레이드 비용에는 쓰이지 않는다'}</p>
          {uses.length > 0 && <p>재료로 쓰는 것 <b>{uses.map((r) => SYMBOL[r]).join(' · ')}</b></p>}
          {hover === 'nitrogen' && <p>탄소에서 갈라진 곁가지. 사다리를 오르는 데는 쓰이지 않는다</p>}
        </div>
        {PARTICLES.map((r, i) => (
          <button key={r} data-particle={r} class={`el known ${hover === r ? 'on' : ''}`} style={{ gridColumn: i + 1, gridRow: PART_ROW, '--c': RES_COLOR[r] }} onPointerEnter={() => setHover(r)} onFocus={() => setHover(r)} onClick={() => replay(r)}>
            <b>{SYMBOL[r]}</b><small>{RES_NAME[r]}</small><Energy r={r} />
          </button>
        ))}
      </div>
      <p class="legend">칸 아래 ⚡ 는 하나 만들 때 생기는 에너지 · 발견한 칸을 누르면 발견 카드 · 보유량은 공허주머니와 모든 보관함의 합계 · E 닫기</p>
    </section>
  );
}

// ── 항성 (UI 11장) ──────────────────────────────────
function drawSun(c: CanvasRenderingContext2D, size: number, fill: number, t: number) {
  const m = size / 2, R = size * 0.36;
  c.clearRect(0, 0, size, size);
  if (fill < 1) { c.strokeStyle = 'rgba(160,190,240,.45)'; c.lineWidth = 2; c.setLineDash([6, 7]); c.beginPath(); c.arc(m, m, R, 0, 7); c.stroke(); c.setLineDash([]); }
  // 넓이가 진행도와 같도록 가운데부터 채운다
  const r = R * Math.sqrt(Math.min(1, fill));
  if (r < 0.5) return;
  const halo = c.createRadialGradient(m, m, r * 0.8, m, m, r * 1.35 + 14);
  halo.addColorStop(0, `rgba(255,180,70,${0.5 + 0.08 * Math.sin(t * 2)})`); halo.addColorStop(1, 'rgba(255,120,30,0)');
  c.fillStyle = halo; c.beginPath(); c.arc(m, m, r * 1.35 + 14, 0, 7); c.fill();
  const body = c.createRadialGradient(m - r * 0.2, m - r * 0.2, 0, m, m, r);
  body.addColorStop(0, '#fffbe6'); body.addColorStop(0.45, '#ffd978'); body.addColorStop(0.85, '#ffa033'); body.addColorStop(1, '#ff7a1a');
  c.fillStyle = body; c.beginPath();
  for (let a = 0; a <= 240; a++) { const k = (a / 240) * Math.PI * 2, q = r * (1 + 0.004 * Math.sin(k * 9 + t * 1.6) + 0.003 * Math.sin(k * 23 - t * 2.1)); c.lineTo(m + Math.cos(k) * q, m + Math.sin(k) * q); }
  c.fill();
  c.save(); c.clip(); c.globalCompositeOperation = 'overlay';
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4 + t * 0.05, d = r * Math.sqrt((i + 0.5) / 26), w = r * (0.16 + 0.07 * Math.sin(i * 5 + t));
    const x = m + Math.cos(a) * d, y = m + Math.sin(a) * d, q = c.createRadialGradient(x, y, 0, x, y, w);
    q.addColorStop(0, i % 3 ? 'rgba(255,255,210,.35)' : 'rgba(170,50,0,.4)'); q.addColorStop(1, 'rgba(255,160,60,0)');
    c.fillStyle = q; c.fillRect(x - w, y - w, w * 2, w * 2);
  }
  c.restore();
}
function Sun({ size, fill }: { size: number; fill: () => number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, k = Math.min(devicePixelRatio || 1, 2), c = cv.getContext('2d')!;
    cv.width = cv.height = size * k;
    let raf = 0;
    const f = (now: number) => { raf = requestAnimationFrame(f); c.setTransform(k, 0, 0, k, 0, 0); drawSun(c, size, fill(), now / 1000); };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [size]);
  return <canvas ref={ref} style={px({ width: size, height: size })} />;
}
export function StarModal() {
  const s = useStore(), g = s.game, rt = g.rt[s.starCell], rate = g.last.cellFx[s.starCell]?.star ?? 0;
  const close = () => { s.screen = null; s.notify(); };
  if (!rt) return null;
  return (
    <div class="shade" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal panel star" data-testid="star">
        <button class="x" aria-label="닫기" onClick={close}>×</button>
        <Sun size={420} fill={() => (store.game.rt[store.starCell]?.star ?? 0) / STAR_GOAL} />
        <h2>태양의 {starPercent(rt.star).toFixed(1)}%</h2>
        <p>들어온 수소 {num(rt.star)} / {num(STAR_GOAL)}</p>
        <p>초당 {num(rate)} · {rt.star >= STAR_GOAL * (1 - 1e-12) ? '완성' : rate > 0 ? `남은 시간 ${fmtTime((STAR_GOAL - rt.star) / rate)}` : '들어오는 수소가 없다'}</p>
      </div>
    </div>
  );
}
export function Ending() {
  const s = useStore(), t = s.game.endedAt ?? 0, h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
  return (
    <div class="ending" data-testid="ending">
      <div class="flash" />
      <Sun size={Math.min(620, innerHeight * 0.62)} fill={() => 1} />
      <h1>우주를 만드는 법</h1>
      <p>수소 10<sup>57</sup> 개. 태양 하나가 빛나기 시작했다.</p>
      <p class="time">플레이 시간 {h > 0 ? `${h}시간 ` : ''}{m}분 {Math.floor(t % 60)}초</p>
      <div class="acts"><button class="primary" onClick={() => { s.screen = null; s.notify(); }}>계속 보기</button><button onClick={askReset}>처음부터</button></div>
    </div>
  );
}

// ── 청사진 선택 ──────────────────────────────────────
export function BlueprintPicker() {
  const s = useStore(), g = s.game, t = s.bpTarget;
  const close = () => { s.screen = null; s.bpTarget = null; s.notify(); };
  const grid = t && E.gridAt(g, t.place), cur = grid?.cells[t!.cell];
  if (!t || !grid || cur?.kind !== 'warp') return null;
  const rename = (id: number, name: string) => { s.dialog = { title: '청사진 이름 바꾸기', input: name, ok: '바꾸기', cancel: '취소', onOk: (x) => E.renameBlueprint(g, id, x) }; s.notify(); };
  const remove = (id: number, name: string) => { s.dialog = { title: `“${name}” 청사진을 지울까요?`, body: '이미 놓은 장치는 그대로 남습니다.', ok: '지우기', cancel: '취소', danger: true, onOk: () => { E.deleteBlueprint(g, id); if (s.placing?.bp === id) s.setTool('select'); } }; s.notify(); };
  const choose = (id: number) => { const f = E.applyBlueprint(g, t.place, t.cell, id); if (f) s.fail(f); else { s.toast('청사진대로 바꿨다'); close(); } s.notify(); };
  return (
    <div class="shade" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal panel bp-pick" data-testid="bp-pick">
        <button class="x" aria-label="닫기" onClick={close}>×</button>
        <h2>청사진 선택</h2>
        {!g.blueprints.length && <p class="empty">저장한 청사진이 없다</p>}
        <div class="list">
          {g.blueprints.map((b) => {
            const d = E.bpDevice(b), a = analysisOf(g, b.design), out = a.modes.reduce((x, m) => x + m.out, 0);
            const now = cur.bp === b.id && cur.design === b.design, ok = E.canUse(g, d) && fits(grid, d), cost = E.applyCost(g, t.place, t.cell, b.id);
            return (
              <div key={b.id} class={`row ${now ? 'on' : ''}`}>
                <DeviceIcon d={d} out={a.outRes} size={44} />
                <span class="txt"><b>{b.name}</b><small>{b.design.tier}단계{a.outRes && out < 1e60 ? ` · ${RES_NAME[a.outRes]} ${num(out)}/초` : ''} · 비용 {num(price(d))}</small></span>
                <button onClick={() => rename(b.id, b.name)}>이름 변경</button>
                <button class="danger" onClick={() => remove(b.id, b.name)}>삭제</button>
                <button class="primary" data-bp={b.id} disabled={now || !ok} title={ok ? undefined : '이 자리에는 놓을 수 없는 단계다'} onClick={() => choose(b.id)}>
                  {now ? '쓰는 중' : cost > 0 ? `고르기 · ${num(cost)}` : cost < 0 ? `고르기 · +${num(-cost)} 환불` : '고르기'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── 설정 · 확인 창 · 알림 ──────────────────────────────
const askReset = () => { store.dialog = { title: '처음부터 다시 시작할까요?', body: '지금까지의 진행이 모두 지워집니다. 되돌릴 수 없습니다.', ok: '지우고 새로 시작', cancel: '취소', danger: true, onOk: () => store.reset() }; store.notify(); };
const NOTATIONS: [Notation, string, string][] = [['sci', '과학적 표기', '6.80e18'], ['eng', '공학 표기', '6.80e18 · 120e18'], ['kor', '한국어 단위', '680경']];
export function SettingsModal() {
  const s = useStore(), close = () => { s.screen = null; s.notify(); };
  return (
    <div class="shade" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal panel settings" data-testid="settings">
        <button class="x" aria-label="닫기" onClick={close}>×</button>
        <h2>설정</h2>
        <h4>큰 수 표기</h4>
        {NOTATIONS.map(([k, n, ex]) => <label key={k}><input type="radio" name="notation" checked={s.settings.notation === k} onChange={() => s.set({ notation: k })} />{n}<small>{ex}</small></label>)}
        <h4>연결선</h4>
        <label><input type="checkbox" checked={s.settings.showWires} onChange={(e) => s.set({ showWires: e.currentTarget.checked })} />늘 모든 선 보기</label>
        <h4>진행</h4>
        <p>자동으로 저장된다. 꺼 둔 동안에는 진행되지 않는다.</p>
        <button class="danger" onClick={askReset}>처음부터 다시 시작</button>
      </div>
    </div>
  );
}
export function DialogBox() {
  const s = useStore(), d = s.dialog, input = useRef<HTMLInputElement>(null), ok = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (d?.input !== undefined) { input.current?.focus(); input.current?.select(); } else ok.current?.focus(); }, [d]);
  if (!d) return null;
  const done = () => { const text = input.current?.value ?? ''; s.dialog = null; d.onOk(text); s.notify(); };
  return (
    <div class="shade top-most" role="dialog" aria-label={d.title}>
      <form class="modal panel dialog" data-testid="dialog" onSubmit={(e) => { e.preventDefault(); done(); }}>
        <h3>{d.title}</h3>
        {d.body && <p>{d.body}</p>}
        {d.input !== undefined && <input ref={input} defaultValue={d.input} maxLength={24} />}
        <div class="acts">{d.cancel && <button type="button" onClick={() => { s.dialog = null; d.onCancel?.(); s.notify(); }}>{d.cancel}</button>}<button ref={ok} class={d.danger ? 'danger' : 'primary'}>{d.ok}</button></div>
      </form>
    </div>
  );
}
export const Toasts = () => { const s = useStore(); return <div class="toasts" aria-live="polite">{s.toasts.map((t) => <div key={t.id} class={`toast panel ${t.kind}`}>{t.text}</div>)}</div>; };
