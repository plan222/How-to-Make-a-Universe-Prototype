// 첫 발견 카드 (UI 8.1). 핵자 · 원자를 처음 만든 순간 한가운데에 뜬다. 시뮬레이션은 멈추지 않는다
import { MADE, RECIPES, RES_NAME, SYMBOL, type Made, type Res } from '../core/data';
import { DISCOVERIES, discoveryIndex, discoveryLines, recipeLine } from '../core/discoveries';
import { useStore } from '../app/store';
import { RES_COLOR } from '../render/colors';

const C = 200;
/** 날아오는 출발점: 가운데에서 바깥으로 밀어낸 자리 */
const from = (x: number, y: number, i: number) => {
  const a = Math.atan2(y - C, x - C) + (i % 2 ? 0.5 : -0.5), d = 230;
  return { '--dx': `${Math.cos(a) * d}px`, '--dy': `${Math.sin(a) * d}px`, '--k': `${(i % 7) * 0.04}s` };
};

function Ball({ x, y, r, color, i, label }: { x: number; y: number; r: number; color: string; i: number; label?: string }) {
  return (
    <g class="fly" style={from(x, y, i)}>
      <circle cx={x} cy={y} r={r} fill={`url(#ball-${color.slice(1)})`} stroke="rgba(0,0,0,.35)" stroke-width="1" />
      {label && <text x={x} y={y + r * 0.36} text-anchor="middle" font-size={r} font-weight="700" fill="#10162a">{label}</text>}
    </g>
  );
}
const Grad = ({ c }: { c: string }) => (
  <radialGradient id={`ball-${c.slice(1)}`} cx="35%" cy="32%" r="70%">
    <stop offset="0" stop-color="#fff" stop-opacity=".85" /><stop offset=".3" stop-color={c} /><stop offset="1" stop-color={c} stop-opacity=".75" />
  </radialGradient>
);

/** 핵자: 쿼크 세 개 삼각형 + 글루온 점선 */
function Nucleon({ r }: { r: Made }) {
  const qs = Object.entries(RECIPES[r]!).flatMap(([k, n]) => Array<Res>(n!).fill(k as Res));
  const pts = qs.map((_, i) => { const a = -Math.PI / 2 + (i * Math.PI * 2) / 3; return { x: C + Math.cos(a) * 62, y: C + Math.sin(a) * 62 }; });
  return (
    <>
      <circle class="shell" cx={C} cy={C} r={130} fill="none" stroke={RES_COLOR[r]} stroke-width="3" opacity=".8" />
      <circle class="glow" cx={C} cy={C} r={130} fill={RES_COLOR[r]} />
      {pts.map((p, i) => { const q = pts[(i + 1) % 3]; return <line key={i} class="gluon" x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#cfd8ff" stroke-width="2" stroke-dasharray="5 6" opacity=".55" />; })}
      {pts.map((p, i) => <Ball key={i} x={p.x} y={p.y} r={34} color={RES_COLOR[qs[i]]} i={i} label={SYMBOL[qs[i]]} />)}
    </>
  );
}

/** 원자: 원자핵(양성자 · 중성자 공) + 전자 껍질 */
function Atom({ r }: { r: Made }) {
  const d = DISCOVERIES[r], p = d.p!, n = d.n!, A = p + n, shells = d.shells!;
  const b = 15, many = A > 20;
  const nucR = many ? 58 : 0.92 * b * Math.sqrt(Math.max(0, A - 1)) + b;
  const base = nucR + 26, gap = shells.length > 1 ? Math.min(46, (184 - base) / (shells.length - 1)) : 0;
  // 해바라기 배치. 바깥부터 그려 가운데 공이 위에 온다
  const balls = Array.from({ length: many ? 0 : A }, (_, i) => {
    const rr = 0.92 * b * Math.sqrt(i), a = i * 2.39996;
    const isP = Math.floor(((i + 1) * p) / A) > Math.floor((i * p) / A);
    return { x: C + Math.cos(a) * rr, y: C + Math.sin(a) * rr, c: RES_COLOR[isP ? 'proton' : 'neutron'], i };
  }).reverse();
  let k = 0;
  // 작은 원자도 그림 패널을 채우게 키운다
  const f = Math.min(2.2, 168 / (base + (shells.length - 1) * gap));
  return (
    <g transform={`translate(${C} ${C}) scale(${f}) translate(${-C} ${-C})`}>
      {shells.map((_, s) => <circle key={s} class="shell" cx={C} cy={C} r={base + s * gap} fill="none" stroke="#7d5cc9" stroke-width="2" opacity=".75" />)}
      <circle class="glow" cx={C} cy={C} r={nucR + 8} fill="#ffd9a0" />
      {many ? (
        <g class="fly" style={from(C, C - 1, 0)}>
          <circle cx={C} cy={C} r={nucR} fill="url(#clump)" stroke="rgba(0,0,0,.3)" />
          <text x={C} y={C + 6} text-anchor="middle" font-size="17" font-weight="700" fill="#fff">p {p} · n {n}</text>
        </g>
      ) : balls.map((q) => <Ball key={q.i} x={q.x} y={q.y} r={b} color={q.c} i={q.i} />)}
      {shells.flatMap((m, s) => Array.from({ length: m }, (_, j) => {
        const a = (j / m) * Math.PI * 2 + s * 0.5 + (m === 2 ? 0 : Math.PI / 4), R = base + s * gap;
        const x = C + Math.cos(a) * R, y = C + Math.sin(a) * R;
        return <Ball key={`${s}-${j}`} x={x} y={y} r={7.5} color={RES_COLOR.electron} i={k++} />;
      }))}
    </g>
  );
}

export function DiscoveryCard() {
  const s = useStore(), r = s.found[0];
  if (!r) return null;
  const d = DISCOVERIES[r], g = s.game, atom = d.z !== undefined, name = RES_NAME[r];
  const nth = discoveryIndex(g, r), more = s.found.length - 1;
  const parts: [Res, number][] = atom ? [['proton', d.p!], ['neutron', d.n!], ['electron', d.z!]] : (Object.entries(RECIPES[r]!) as [Res, number][]);
  const sub = atom ? `${d.en} · ${SYMBOL[r]} · 원자번호 ${d.z} · 원자량 ${d.mass}` : `${d.en} · 기호 ${SYMBOL[r]} · 전하 ${d.charge} · ${recipeLine(r)}`;
  const lines = discoveryLines(g, r);
  return (
    <div class={`shade top-most found-shade ${s.foundSkip ? 'skip' : ''}`} data-testid="discovery" onPointerDown={(e) => { if (e.target === e.currentTarget) s.foundInput('continue'); }}>
      <div class="found" key={`${r}-${s.foundAt}`}>
        <div class="pic">
          <svg viewBox="0 0 400 400" width="380" height="380">
            <defs>
              {[...new Set([...MADE.map((x) => RES_COLOR[x]), RES_COLOR.up_quark, RES_COLOR.down_quark, RES_COLOR.electron])].map((c) => <Grad key={c} c={c} />)}
              <radialGradient id="clump" cx="38%" cy="34%" r="70%"><stop offset="0" stop-color="#ffb3b8" /><stop offset=".45" stop-color={RES_COLOR.proton} /><stop offset="1" stop-color={RES_COLOR.neutron} /></radialGradient>
            </defs>
            {atom ? <Atom r={r} /> : <Nucleon r={r} />}
          </svg>
          <div class="chips">{parts.map(([k, n]) => <span key={k} style={{ '--c': RES_COLOR[k] }}>{RES_NAME[k]} {n}</span>)}</div>
        </div>
        <div class="txt">
          <div class="head t"><i />새로운 발견<span>발견 {nth} / {MADE.length}{more > 0 && ` · 다음 발견 ${more}개 더`}</span></div>
          <h1 class="t">{name}</h1>
          <p class="sub t">{sub}</p>
          {atom && <p class="combo t">이 게임의 조합: {recipeLine(r)}</p>}
          <p class="desc t">{d.desc}</p>
          <p class="hist t">인류의 발견 · {d.history}</p>
          {lines.length > 0 && <div class="can t"><b>이제 할 수 있는 것</b>{lines.map((l) => <div key={l}>· {l}</div>)}</div>}
          <div class="acts t">
            <button class="go" onClick={() => s.foundInput('continue')}>계속 <kbd>Enter</kbd></button>
            {s.has('manual_quark_generator') && <button onClick={() => s.foundInput('codex')}>도감에서 보기 <kbd>E</kbd></button>}
          </div>
        </div>
      </div>
    </div>
  );
}
