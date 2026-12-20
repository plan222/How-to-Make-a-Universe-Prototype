import { KIND_NAME, RESOURCES, RES_NAME, type Res } from '../core/data';
import type { Analysis } from '../core/analysis';
import { isResult, designPrice, hasOutput, isEmptyZone, links, supplyId, type Design } from '../core/design';
import * as E from '../core/edit';
import { analysisOf } from '../core/game';
import { useStore } from '../app/store';
import { ResIcon, num } from './bits';
import { LEFT, SIDE_W, type Layout } from './layout';
import { HEX_R, cellCount, cornerDir, inBoard, viewCenter } from '../core/hex';
import { dimOf } from '../core/design';
import { RES_COLOR } from '../render/colors';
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

/** 구역 안을 볼 때 판 왼쪽 빈 곳의 요약: 입력 → 출력 · 에너지 · 비용 · 쓴 칸, 경고 (UI 6장, ROADMAP B116). 공급 화살표를 누르면 자원을 고른다 */
export function ZoneBar({ l, port, setPort }: { l: Layout; port: number | null; setPort: (p: number | null) => void }) {
  const s = useStore(), g = s.game, p = s.place;
  const d = E.gridAt(g, p) as Design, a = analysisOf(g, d);
  const parent = E.gridAt(g, p, p.path.length - 1), here = parent.cells[p.path[p.path.length - 1]];
  const ins = a.modes.flatMap((m) => m.needs), energy = a.modes[0]?.fx.energy ?? 0;
  const used = d.cells.filter((c) => !isEmptyZone(c)).length, warn = warnings(d, a);
  return (
    <>
      <div class="zone-bar panel" data-testid="zone-bar" style={px({ left: Math.max(LEFT, l.x - SIDE_W - 12), top: l.y, width: SIDE_W })}>
        <h4>{here ? E.zoneName(g, here) : '빈 구역'}<small>{d.tier}단 구역</small></h4>
        {special(g.stats.special_zone, d) && <em class="special" title="생성기 한 종류만 둔 1단 구역: 생성기 생산량 ×2 (눈송이)">특화 구역 ×2</em>}
        <dl>
          <dt>입력</dt><dd>{ins.length ? ins.map((i) => <span key={i.port}><ResIcon res={i.res} size={18} />{i.rate > 1e60 ? '들어오는 만큼' : `${num(i.rate)}/초`}</span>) : <span>없음</span>}</dd>
          {/* 결과구 셋: 쓰는 결과구마다 자원과 초당 양 */}
          <dt>출력</dt><dd>{a.outsRes.some((r) => r) ? a.outsRes.map((r, k) => r && <span key={k}><ResIcon res={r} size={18} />{num(a.modes.reduce((x, m) => x + (m.outs[k] ?? 0), 0))}/초</span>) : <span>없음</span>}</dd>
          <dt>에너지</dt><dd><span><ResIcon res="energy" size={18} />{num(energy)}/초</span></dd>
          <dt>비용</dt><dd>{num(designPrice(d))}</dd>
          <dt>{d.tier === 1 ? '장치' : '칸'}</dt><dd>{d.tier === 1 ? <span data-testid="zone-limit">장치 {E.limitedCount(d)} / {E.deviceLimit(g, p)}</span> : `${used} / ${cellCount(dimOf(d))}칸`}</dd>
        </dl>
        <button onClick={() => { const k = E.connectRest(g, p); s.toast(k ? `${k}개를 결과로 이었다` : '결과로 이을 출력이 없다'); s.notify(); }}>남은 출력 → 결과</button>
        {warn.length > 0 && <div class="warns">{warn.slice(0, 4).map((t) => <span key={t}>{t}</span>)}</div>}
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

/** 구역 지도 (ROADMAP B116): 같은 단 구역들을 판 오른쪽 빈 곳에 작게 그린다. 누르면 그 구역으로 간다. 지금 구역은 밝게, 천체 조립기 칸은 못 간다 */
export function ZoneMap({ l }: { l: Layout }) {
  const s = useStore(), g = s.game, p = s.place;
  const parent = E.gridAt(g, p, p.path.length - 1), here = p.path[p.path.length - 1], dm = dimOf(parent);
  // 칸 가운데들의 테두리 + 육각 반지름
  const vs = parent.cells.flatMap((_, i) => (inBoard(dm, i) ? [viewCenter(dm, i)] : [])), pad = HEX_R + 0.05;
  const x0 = Math.min(...vs.map((v) => v.x)) - pad, y0 = Math.min(...vs.map((v) => v.y)) - pad;
  const w = Math.max(...vs.map((v) => v.x)) + pad - x0, h = Math.max(...vs.map((v) => v.y)) + pad - y0;
  const hex = (x: number, y: number) => [0, 1, 2, 3, 4, 5].map((k) => { const c = cornerDir(k); return `${x + c.x * HEX_R * 0.94},${y + c.y * HEX_R * 0.94}`; }).join(' ');
  const left = Math.min(innerWidth - SIDE_W - 8, l.x + l.span + 12);
  return (
    <div class="zone-map panel" data-testid="zone-map" style={px({ left, top: l.y, width: SIDE_W })}>
      <h4>구역 지도<small>W A S D</small></h4>
      <svg viewBox={`${x0} ${y0} ${w} ${h}`} style={{ maxHeight: `${Math.max(160, innerHeight - l.y - 140)}px` }}>
        {parent.cells.map((c, i) => {
          if (!inBoard(dm, i)) return null;
          const v = viewCenter(dm, i), cel = c?.kind === 'celestial', zone = c?.kind === 'zone' && c.design ? c : null;
          const out = zone ? analysisOf(g, zone.design!).outsRes.find((r) => r) : null;
          return (
            <g key={i} data-zone={i} class={`${i === here ? 'here' : ''} ${cel ? 'cel' : ''} ${zone && !isEmptyZone(zone) ? 'full' : 'empty'}`} onClick={() => s.jump(i)}>
              <title>{cel ? '천체 조립기' : `${E.coordName(dm, i)}${zone ? ` · ${E.zoneName(g, zone)}` : ' · 빈 구역'}`}</title>
              <polygon points={hex(v.x, v.y)} style={out ? { fill: RES_COLOR[out as Res], fillOpacity: i === here ? 0.55 : 0.3 } : undefined} />
              <text x={v.x} y={v.y + 0.12}>{cel ? '★' : E.coordName(dm, i)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
