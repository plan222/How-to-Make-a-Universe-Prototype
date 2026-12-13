import { ASSEMBLER_STOCK, BASIC_STORAGE_CAP, KIND_NAME, RECIPES, RECIPE_IDS, RESOURCES, RES_NAME, SYMBOL, isManualGen, type Res } from '../core/data';
import { REASON_TEXT, starPercent, type CellStatus } from '../core/analysis';
import { RESULT, hasOutput, links, price } from '../core/design';
import * as E from '../core/edit';
import { analysisOf, boost, emptySlots, emptyStore, portKind, storeBlocked, storeTotal } from '../core/game';
import { recipeUnlocked } from '../core/tree';
import { deviceName, useStore } from '../app/store';
import { ResIcon, num } from './bits';
import { pulse } from './hud';
import { outdatedCells } from './scene';
import { px } from './px';

export const recipeText = (r: Res) => Object.entries(RECIPES[r]!).map(([k, n]) => `${SYMBOL[k as Res]}${n > 1 ? ` ${n}` : ''}`).join(' + ');
export function reasonText(st: CellStatus | null): string | null {
  if (!st || st.reason === 'ok') return null;
  if (st.reason === 'short') return `${RES_NAME[st.short!.res]} 모자람 (필요 ${num(st.short!.need)}/초, 받는 중 ${num(st.short!.got)}/초)`;
  return REASON_TEXT[st.reason];
}

/** 선택한 장치 위의 팝업 (UI U5.5). 칸이 화면 위쪽이면 아래에 붙는다 */
export function Popup({ main, x, y, cell }: { main: boolean; x: number; y: number; cell: number }) {
  const s = useStore(), g = s.game, p = main ? s.main : s.open!;
  if (s.sel.length > 1 && s.tool !== 'demolish' && !s.mode) return <Many main={main} x={x} y={y} cell={cell} />;
  if (s.sel.length !== 1 || s.mode || s.tool === 'place' || s.tool === 'demolish' || s.pasting) return null;
  const i = s.sel[0], grid = E.gridAt(g, p), d = grid.cells[i];
  if (!d) return null;
  const st = (main ? g.last : analysisOf(g, grid as never).grid).cells[i], rt = main ? g.rt[i] : null;
  const cx = x + ((i % grid.size) + 0.5) * cell, top = y + Math.floor(i / grid.size) * cell;
  // 바로 위 장치를 되도록 가리지 않게, 수동 생성기 팝업은 낮게 만든다
  const below = top < (isManualGen(d.kind) ? 230 : 360);
  const left = Math.max(150, Math.min(innerWidth - 150, cx));
  const reason = reasonText(st), outs = links(grid).filter((l) => l.from === i);
  const set = (f: () => void) => () => { f(); s.notify(); };
  const full = rt && rt.queue.length >= g.stats.output_queue;
  const stored = rt ? (Object.entries(rt.store) as [Res, number][]).filter(([, v]) => v > 0) : [];
  return (
    <div class={`popup panel ${below ? 'below' : ''} ${isManualGen(d.kind) ? 'slim' : ''}`} style={px({ left, top: below ? top + cell + 8 : top - 8 })} data-testid="popup" onPointerDown={(e) => e.stopPropagation()}>
      {reason && <p class="bad">{reason}</p>}
      <h4>{deviceName(d)}{d.kind === 'warp' && <span class="tag">{d.design!.tier}단계</span>}{rt && isManualGen(d.kind) && <span class="tag">쌓임 {rt.queue.length} / {g.stats.output_queue}</span>}</h4>
      {rt && d.kind === 'manual_assembler' && <>
        <div class="slots">{[0, 1, 2].map((k) => <span key={k}>{rt.slots[k] && <ResIcon res={rt.slots[k]} size={26} />}</span>)}
          <b>{rt.crafting ? `${RES_NAME[rt.crafting]} 조립 중` : rt.slots.length ? '재료를 더 넣기' : '재료를 끌어 넣기'}</b></div>
        <button class="make bar-only" disabled={rt.making < 0 || !g.stats.click_boost} onClick={set(() => boost(g, i))} aria-label="빨리 조립하기"><i style={{ width: `${rt.making >= 0 ? Math.min(100, rt.making * 100) : 0}%` }} /></button>
        <div class="io" data-testid="stock">대기 {rt.stock.length ? [...new Set(rt.stock)].map((r) => <span key={r}><ResIcon res={r} size={17} />{rt.stock.filter((x) => x === r).length} / {ASSEMBLER_STOCK}</span>) : <span>없음</span>}</div>
        <p>쌓임 {rt.queue.length} / {g.stats.output_queue}{rt.slots.length > 0 && s.showPalette && <button class="link" onClick={set(() => emptySlots(g, i))}>재료 비우기</button>}</p>
        {full && <p class="note">가득 쌓여 멈췄다. 출력을 보관함에 잇는다</p>}
        <p class="note">양성자 u u d · 중성자 u d d{recipeUnlocked(g.levels, 'hydrogen') ? ' · 수소 p e' : ''}</p>
      </>}
      {rt && d.kind === 'manual_storage' && <p>담김 {num(storeTotal(rt))} / {BASIC_STORAGE_CAP}</p>}
      {d.kind === 'assembler' && <div class="recipes">{RECIPE_IDS.filter((r) => recipeUnlocked(g.levels, r)).map((r) => (
        <button key={r} class={d.recipe === r ? 'on' : ''} data-recipe={r} title={`${RES_NAME[r]} = ${recipeText(r)}`} onClick={set(() => E.modify(g, p, i, { recipe: r }))}><ResIcon res={r} size={24} /></button>))}
        <p class="note">{d.recipe ? `${RES_NAME[d.recipe]} = ${recipeText(d.recipe)}` : '만들 것을 고르기'}</p></div>}
      {d.kind === 'void_out' && <div class="recipes">{RESOURCES.filter((r) => (g.void[r] ?? 0) > 0 || g.registered.includes(r) || d.res === r).map((r) => (
        <button key={r} class={d.res === r ? 'on' : ''} title={RES_NAME[r]} onClick={set(() => E.modify(g, p, i, { res: r }))}><ResIcon res={r} size={24} /></button>))}
        {!d.res && <p class="note">꺼낼 자원을 고르기</p>}</div>}
      {st && !d.kind.startsWith('manual') && <div class="io">
        {st.ins.map((x) => <span key={x.res}>들어옴 <ResIcon res={x.res} size={17} />{num(x.rate)}/초</span>)}
        {st.out && <span>나감 <ResIcon res={st.out.res} size={17} />{num(st.out.rate)}/초</span>}
      </div>}
      {(d.kind === 'void_in' || d.kind === 'void_out') && <p>속도 상한 {num(g.stats.void_io_speed)}/초</p>}
      {d.kind === 'star' && rt && <p>태양의 {starPercent(rt.star).toFixed(1)}%<button class="link" onClick={set(() => { s.starCell = i; s.screen = 'star'; })}>상세 보기</button></p>}
      {main && storeBlocked(g, i) && <div class="io">{stored.slice(0, 6).map(([r, v]) => <span key={r}>보유 <ResIcon res={r} size={17} />{num(v)}</span>)}
        <button class="link" onClick={set(() => { s.dialog = { title: '보관함을 비울까요?', body: '안에 든 재료가 모두 사라집니다.', ok: '비우기', cancel: '취소', danger: true, onOk: () => emptyStore(g, i) }; })}>비우기</button></div>}
      {s.showPalette && hasOutput(d) && <>
        <button class={`link-btn ${pulse(s, 'link')}`} onClick={() => s.setMode({ kind: 'link', from: [i] })}>출력 연결하기</button>
        {outs.length > 0 && <div class="outs">{outs.slice(0, 4).map((l) => { const t = l.to === RESULT ? '결과' : KIND_NAME[grid.cells[l.to]!.kind], r = main && d.kind === 'manual_storage' ? portKind(g, l.to, l.port) : null; return (
          <span key={`${l.to},${l.port}`}>→ {t}{r && <ResIcon res={r} size={15} />}{l.auto ? <small>맞닿음</small> : <button aria-label={`${t} 연결 끊기`} title="연결 끊기" onClick={set(() => E.disconnect(g, p, l))}>×</button>}</span>); })}{outs.length > 4 && <span>외 {outs.length - 4}</span>}</div>}
      </>}
      {d.kind === 'warp' && <div class="warp-acts">
        <button class="primary" onClick={() => s.openCell(i)}>편집</button>
        <button disabled={!g.blueprints.length} title={g.blueprints.length ? undefined : '장치를 편집하고 청사진으로 저장하면 쓸 수 있다'} onClick={() => s.openBlueprints(p, i)}>청사진 선택</button>
      </div>}
      <div class="foot">
        <small>{main && rt?.free ? '무료로 놓음' : `비용 ${num(price(d))}`}</small>
        {main && d.design && outdatedCells(g, g.main).has(i) && <button title={s.money(E.upgradeCost(g, [i]))} onClick={set(() => s.fail(E.upgrade(g, [i])))}>교체</button>}
        <button onClick={() => s.setMode({ kind: 'move', cell: i })}>옮기기</button>
        {s.showPalette && <button title="회전 (R)" onClick={set(() => E.rotate(g, p, [i]))}>회전</button>}
        {s.canDemolish && <button onClick={set(() => { s.fail(E.remove(g, p, [i])); if (!E.gridAt(g, p).cells[i]) s.sel = []; })}>철거</button>}
      </div>
    </div>
  );
}

/** 여럿을 골랐을 때 */
function Many({ main, x, y, cell }: { main: boolean; x: number; y: number; cell: number }) {
  const s = useStore(), g = s.game, p = main ? s.main : s.open!, grid = E.gridAt(g, p), n = grid.size;
  const xs = s.sel.map((i) => i % n), top = y + Math.min(...s.sel.map((i) => Math.floor(i / n))) * cell;
  const from = s.sel.filter((i) => grid.cells[i] && hasOutput(grid.cells[i]!)), below = top < 190;
  return (
    <div class={`popup panel slim ${below ? 'below' : ''}`} data-testid="popup" style={px({ left: Math.max(150, Math.min(innerWidth - 150, x + ((Math.min(...xs) + Math.max(...xs) + 1) / 2) * cell)), top: below ? y + (Math.max(...s.sel.map((i) => Math.floor(i / n))) + 1) * cell + 8 : top - 8 })}>
      <h4>장치 {s.sel.length}개</h4>
      {from.length > 0 && <button class="link-btn" onClick={() => s.setMode({ kind: 'link', from })}>출력 한꺼번에 연결하기</button>}
      <div class="foot"><button onClick={() => s.setMode({ kind: 'move', cell: s.sel[0], cells: s.sel })}>옮기기</button><button onClick={() => { E.rotate(g, p, s.sel); s.notify(); }}>회전</button>{s.canDemolish && <button onClick={() => { s.fail(E.remove(g, p, s.sel)); s.sel = s.sel.filter((i) => E.gridAt(g, p).cells[i]); s.notify(); }}>철거</button>}</div>
    </div>
  );
}
