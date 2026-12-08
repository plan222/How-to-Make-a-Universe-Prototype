import { useState } from 'preact/hooks';
import { KIND_NAME, RESOURCES, RES_NAME, type Res } from '../core/data';
import type { Analysis } from '../core/analysis';
import { RESULT, designPrice, hasOutput, links, supplyId, type Design } from '../core/design';
import * as E from '../core/edit';
import { analysisOf } from '../core/game';
import { useStore } from '../app/store';
import { BoardView } from './BoardView';
import { Popup } from './Popup';
import { ResIcon, num } from './bits';
import { BOTTOM, LEFT, TOP, WINDOW_MARGIN, cellXY, type Layout } from './layout';
import { px } from './px';

/** 놓는 즉시 바뀌는 경고 (UI 6장) */
function warnings(d: Design, a: Analysis): string[] {
  const out: string[] = [], idle = new Map<string, number[]>();
  let loose = 0, short = 0;
  const used = new Set(links(d).map((l) => l.from));
  d.cells.forEach((c, i) => {
    if (!c) return;
    const s = a.grid.cells[i]!;
    if (hasOutput(c) && !used.has(i)) loose++;
    else if (c.kind.startsWith('gen_') && s.act < 0.999) idle.set(KIND_NAME[c.kind], [...(idle.get(KIND_NAME[c.kind]) ?? []), s.act]);
    else if (s.reason === 'short') short++;
  });
  if (!d.cells.some((c) => c)) return ['비어 있다 — 팔레트에서 골라 채운다'];
  if (loose) out.push(`이어지지 않은 출력 ${loose}개`);
  if (!links(d).some((l) => l.to === RESULT)) out.push('결과로 나가는 것이 없다');
  for (const [n, acts] of idle) out.push(`노는 ${n} ${acts.length}대 (${Math.round((1 - acts.reduce((x, y) => x + y, 0) / acts.length) * 100)}%)`);
  if (short) out.push(`재료가 모자란 장치 ${short}대`);
  const bad = a.grid.links.filter((l) => l.bad && !l.auto).length;
  if (bad) out.push(`흐르지 않는 선 ${bad}개`);
  return out;
}

export function WarpWindow({ l }: { l: Layout }) {
  const s = useStore(), g = s.game, p = s.open!, n = E.layers(p);
  const [port, setPort] = useState<number | null>(null);
  const d = E.gridAt(g, p) as Design, a = analysisOf(g, d);
  const bp = E.bpOf(g, E.linkedBp(g, p, n - 1));
  const nameOf = (k: number) => { const t = (E.gridAt(g, p, p.root === 'main' ? k + 1 : k) as Design).tier; return `${E.bpOf(g, E.linkedBp(g, p, k))?.name ?? '공간 왜곡 장치'} · ${t}단계`; };
  const span = d.size + WINDOW_MARGIN * 2;
  // 창 안의 칸은 판의 칸과 같은 크기. 화면이 작을 때만 줄인다
  const chrome = 178 + (n - 1) * 30;
  const cell = Math.floor(Math.min(l.cell, (l.h - TOP - BOTTOM - chrome) / span, (l.w - LEFT - 40) / span));
  const w = Math.max(430, cell * span + 24), h = cell * span + chrome;
  const at = p.root === 'main' ? cellXY(l, p.path[0]) : { x: l.x + 5 * l.cell, y: l.y + 4.5 * l.cell };
  const cx = at.x + l.cell / 2, cy = at.y + l.cell / 2;
  const x = Math.max(LEFT + 8, Math.min(l.w - w - 8, cx - w / 2)), y = Math.max(TOP + 4, Math.min(l.h - BOTTOM - h - 4, cy - h / 2));
  const warn = warnings(d, a), placed = bp ? E.countPlaced(g, bp.id).total : 0;
  const ins = a.modes.flatMap((m) => m.needs), out = a.modes[0]?.out ?? 0, energy = a.modes[0]?.fx.energy ?? 0;
  const bx = x + (w - cell * span) / 2, by = y + 46 + (n - 1) * 30;
  const real = E.isReal(p);
  return (
    <>
      <div key={`${p.path.join()}`} class="warp panel" data-testid="warp" style={px({ left: x, top: y, width: w, transformOrigin: `${cx - x}px ${cy - y}px` })}>
        {Array.from({ length: n - 1 }, (_, k) => <button key={k} class="band" onClick={() => s.closeTo(k + 1)}>{nameOf(k)}</button>)}
        <div class="head">
          <b>{nameOf(n - 1)}</b>
          <small>{bp ? (real ? `청사진 수정 중 · 놓인 수 ${num(placed)}` : '청사진 원본 편집 · 무료') : '청사진과 이어지지 않음'}</small>
          <button aria-label="닫기" onClick={() => s.closeTo(n - 1)}>×</button>
        </div>
        <BoardView key={`${d.size},${cell}`} main={false} cell={cell} margin={WINDOW_MARGIN} onSupply={setPort} />
        <div class="sum">
          {ins.length ? ins.map((i) => <span key={i.port}><ResIcon res={i.res} size={18} />{i.rate > 1e60 ? '들어오는 만큼' : `${num(i.rate)}/초`}</span>) : <span>입력 없음</span>}
          <i>→</i>
          {a.outRes ? <span><ResIcon res={a.outRes} size={18} />{num(out)}/초</span> : <span>출력 없음</span>}
          <span><ResIcon res="energy" size={18} />{num(energy)}/초</span>
          <span class="r">비용 {num(designPrice(d))} · {d.cells.filter((c) => c).length} / {d.size * d.size}칸</span>
        </div>
        <div class="warns">{warn.slice(0, 3).map((t) => <span key={t}>{t}</span>)}</div>
        <div class="acts">
          <button onClick={() => { const k = E.connectRest(g, p); s.toast(k ? `${k}개를 결과로 이었다` : '결과로 이을 출력이 없다'); s.notify(); }}>남은 출력 → 결과</button>
          {bp ? <button class="primary" onClick={() => s.saveOpen()}>청사진에 저장</button>
            : <button class="primary" disabled={!d.cells.some((c) => c)} onClick={() => { s.dialog = { title: '청사진 이름', input: E.defaultName(g, d), ok: '저장', cancel: '취소', onOk: (t) => { E.saveBlueprint(g, p, t.trim() || E.defaultName(g, d)); s.toast('청사진에 저장했다'); } }; s.notify(); }}>청사진에 저장</button>}
          {bp && real && <button onClick={() => { E.detach(g, p); s.toast('이 장치만 따로 고칠 수 있다'); s.notify(); }}>청사진에서 분리</button>}
        </div>
        {port !== null && (
          <div class="picker panel" onPointerDown={(e) => e.stopPropagation()}>
            <h4>{['위', '아래', '왼쪽'][port]} 공급으로 받을 자원</h4>
            <div class="recipes">
              {RESOURCES.filter((r: Res) => ['up_quark', 'down_quark', 'electron'].includes(r) || g.registered.includes(r)).map((r) => (
                <button key={r} class={d.supply[port] === r ? 'on' : ''} data-supply={r} title={RES_NAME[r]} onClick={() => { E.setSupply(g, p, port, r); s.notify(); }}><ResIcon res={r} size={26} /></button>))}
            </div>
            <div class="acts">{d.supply[port] && <button class="link-btn" onClick={() => { s.setMode({ kind: 'link', from: [supplyId(port)] }); setPort(null); }}>이 공급 연결하기</button>}<button onClick={() => { E.setSupply(g, p, port, null); setPort(null); s.notify(); }}>쓰지 않음</button><button onClick={() => setPort(null)}>닫기</button></div>
          </div>
        )}
      </div>
      {port === null && <Popup main={false} x={bx + WINDOW_MARGIN * cell} y={by + WINDOW_MARGIN * cell} cell={cell} />}
    </>
  );
}
