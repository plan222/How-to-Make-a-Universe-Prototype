import { KIND_NAME, RESOURCES, RES_NAME, type Res } from '../core/data';
import type { Analysis } from '../core/analysis';
import { isResult, designPrice, hasOutput, isEmptyZone, links, supplyId, type Design } from '../core/design';
import * as E from '../core/edit';
import { analysisOf } from '../core/game';
import { useStore } from '../app/store';
import { ResIcon, num } from './bits';
import { ZONE_BAR, type Layout } from './layout';
import { px } from './px';

/** 특화 구역: 생성기 한 종류만 두고 조립기 · 천체 조립기가 없는 1단 구역 (PRD 11.7) */
const special = (on: number, d: Design) => {
  const gens = new Set(d.cells.filter((c) => c?.kind.startsWith('gen_')).map((c) => c!.kind));
  return on > 0 && d.tier === 1 && gens.size === 1 && !d.cells.some((c) => c?.kind === 'assembler' || c?.kind === 'celestial');
};
/** 놓는 즉시 바뀌는 경고 (UI 6장) */
function warnings(d: Design, a: Analysis): string[] {
  const out: string[] = [], idle = new Map<string, number[]>();
  let loose = 0, short = 0;
  const used = new Set(links(d).map((l) => l.from));
  d.cells.forEach((c, i) => {
    if (!c || isEmptyZone(c)) return;
    const s = a.grid.cells[i]!;
    if (hasOutput(c) && !used.has(i)) loose++;
    else if (c.kind.startsWith('gen_') && s.act < 0.999) idle.set(KIND_NAME[c.kind], [...(idle.get(KIND_NAME[c.kind]) ?? []), s.act]);
    else if (s.reason === 'short') short++;
  });
  if (!d.cells.some((c) => !isEmptyZone(c))) return ['비어 있다 — 팔레트에서 골라 채운다'];
  if (loose) out.push(`이어지지 않은 출력 ${loose}개`);
  if (!links(d).some((l) => isResult(l.to))) out.push('결과로 나가는 것이 없다');
  for (const [n, acts] of idle) out.push(`노는 ${n} ${acts.length}대 (${Math.round((1 - acts.reduce((x, y) => x + y, 0) / acts.length) * 100)}%)`);
  if (short) out.push(`재료가 모자란 장치 ${short}대`);
  const bad = a.grid.links.filter((l) => l.bad).length;
  if (bad) out.push(`흐르지 않는 선 ${bad}개`);
  return out;
}

/** 구역 안을 볼 때 판 아래 요약 줄: 입력 → 출력 · 에너지 · 비용 · 쓴 칸, 경고 (UI 6장). 공급 화살표를 누르면 자원을 고른다 */
export function ZoneBar({ l, port, setPort }: { l: Layout; port: number | null; setPort: (p: number | null) => void }) {
  const s = useStore(), g = s.game, p = s.place;
  const d = E.gridAt(g, p) as Design, a = analysisOf(g, d);
  const parent = E.gridAt(g, p, p.path.length - 1), here = parent.cells[p.path[p.path.length - 1]];
  const ins = a.modes.flatMap((m) => m.needs), energy = a.modes[0]?.fx.energy ?? 0;
  const used = d.cells.filter((c) => !isEmptyZone(c)).length, warn = warnings(d, a);
  return (
    <>
      <div class="zone-bar panel" data-testid="zone-bar" style={px({ left: l.x, top: l.y + l.spanH + 6, width: l.span, height: ZONE_BAR - 12 })}>
        <div class="sum">
          <b>{here ? E.zoneName(g, here) : '빈 구역'}<small>{d.tier}단 구역</small>{special(g.stats.special_zone, d) && <em class="special" title="생성기 한 종류만 둔 1단 구역: 생성기 생산량 ×2 (눈송이)">특화 구역 ×2</em>}</b>
          {ins.length ? ins.map((i) => <span key={i.port}><ResIcon res={i.res} size={18} />{i.rate > 1e60 ? '들어오는 만큼' : `${num(i.rate)}/초`}</span>) : <span>입력 없음</span>}
          <i>→</i>
          {/* 결과구 셋: 쓰는 결과구마다 자원과 초당 양 */}
          {a.outsRes.some((r) => r) ? a.outsRes.map((r, k) => r && <span key={k}><ResIcon res={r} size={18} />{num(a.modes.reduce((x, m) => x + (m.outs[k] ?? 0), 0))}/초</span>) : <span>출력 없음</span>}
          <span><ResIcon res="energy" size={18} />{num(energy)}/초</span>
          <span class="r">비용 {num(designPrice(d))} · {d.tier === 1 ? <span data-testid="zone-limit">장치 {E.limitedCount(d)} / {E.deviceLimit(g, p)}</span> : `${used} / ${d.cells.length}칸`}</span>
          <button onClick={() => { const k = E.connectRest(g, p); s.toast(k ? `${k}개를 결과로 이었다` : '결과로 이을 출력이 없다'); s.notify(); }}>남은 출력 → 결과</button>
        </div>
        <div class="warns">{warn.slice(0, 3).map((t) => <span key={t}>{t}</span>)}</div>
      </div>
      {port !== null && (
        <div class="picker panel" style={px({ left: l.x + l.span / 2, top: l.y + l.spanH / 2 })} onPointerDown={(e) => e.stopPropagation()}>
          <h4>{['왼쪽', '왼아래', '왼위'][port]} 공급으로 받을 자원</h4>
          <div class="recipes">
            {RESOURCES.filter((r: Res) => ['up_quark', 'down_quark', 'electron'].includes(r) || g.registered.includes(r)).map((r) => (
              <button key={r} class={d.supply[port] === r ? 'on' : ''} data-supply={r} title={RES_NAME[r]} onClick={() => { E.setSupply(g, p, port, r); s.notify(); }}><ResIcon res={r} size={26} /></button>))}
          </div>
          <div class="acts">{d.supply[port] && <button class="link-btn" onClick={() => { s.setMode({ kind: 'link', from: [supplyId(port)] }); setPort(null); }}>이 공급 연결하기</button>}<button onClick={() => { E.setSupply(g, p, port, null); setPort(null); s.notify(); }}>쓰지 않음</button><button onClick={() => setPort(null)}>닫기</button></div>
        </div>
      )}
    </>
  );
}
