import { ASSEMBLER_STOCK, BASIC_STORAGE_CAP, KIND_NAME, RECIPES, RECIPE_IDS, RESOURCES, RES_NAME, SYMBOL, isManualGen, type Res } from '../core/data';
import { REASON_TEXT, type CellStatus } from '../core/analysis';
import { dimOf, isResult, designPrice, hasOutput, ioOf, isStore, links, price, stripCel, type Device, type Io } from '../core/design';
import { CELESTIALS, CEL_COUNT, sizeText } from '../core/celestial';
import { canRecipe, celBlocked, celEta } from '../core/game';
import { fmtTime } from '../core/format';
import { Gauges } from './Celestial';
import { flowerR, viewCenter } from '../core/hex';
import * as E from '../core/edit';
import { fmt } from '../core/format';
import { analysisOf, boost, emptySlots, emptyStore, portKind, storeBlocked, storeTotal } from '../core/game';
import { recipeUnlocked } from '../core/tree';
import { deviceName, useStore } from '../app/store';
import { ResIcon, num } from './bits';
import { px } from './px';

export const recipeText = (r: Res) => Object.entries(RECIPES[r]!).map(([k, n]) => `${SYMBOL[k as Res]}${n > 1 ? ` ${n >= 1e6 ? num(n) : n}` : ''}`).join(' + ');
export function reasonText(st: CellStatus | null): string | null {
  if (!st || st.reason === 'ok') return null;
  if (st.reason === 'short') return `${RES_NAME[st.short!.res]} 모자람 (필요 ${num(st.short!.need)}/초, 받는 중 ${num(st.short!.got)}/초)`;
  return REASON_TEXT[st.reason];
}

/** 선택한 장치 위의 팝업 (UI U5.5). 칸이 화면 위쪽이면 아래에 붙는다 */
export function Popup({ x, y, cell }: { x: number; y: number; cell: number }) {
  const s = useStore(), g = s.game, p = s.place, main = !p.path.length;
  if (s.sel.length > 1 && s.tool !== 'demolish' && !s.mode) return <Many x={x} y={y} cell={cell} />;
  if (s.sel.length !== 1 || s.mode || s.tool === 'place' || s.tool === 'demolish' || s.pasting || s.locked) return null;
  const i = s.sel[0], grid = E.gridAt(g, p), d = grid.cells[i];
  if (!d) return null;
  if (s.detail !== i) return <DetailButton x={x} y={y} cell={cell} i={i} />;
  if (d.kind === 'zone') return <ZonePopup x={x} y={y} cell={cell} i={i} d={d} />;
  if (d.kind === 'celestial') return <CelPopup x={x} y={y} cell={cell} i={i} />;
  const st = (main ? g.last : analysisOf(g, grid as never).grid).cells[i], rt = main ? g.rt[i] : null;
  const cx = x + viewCenter(dimOf(grid), i).x * cell, top = y + (viewCenter(dimOf(grid), i).y - 0.5) * cell;
  // 바로 위 장치를 되도록 가리지 않게, 수동 생성기 팝업은 낮게 만든다
  const below = top < (isManualGen(d.kind) ? 230 : 360);
  const left = Math.max(150, Math.min(innerWidth - 150, cx));
  const reason = reasonText(st), outs = links(grid).filter((l) => l.from === i);
  const set = (f: () => void) => () => { f(); s.notify(); };
  const full = rt && rt.queue.length >= g.stats.output_queue;
  const stored = rt ? (Object.entries(rt.store) as [Res, number][]).filter(([, v]) => v > 0) : [];
  return (
    <div class={`popup panel ${below ? 'below' : ''} ${isManualGen(d.kind) ? 'slim' : ''} ${isStore(d) ? 'store-pop' : ''}`} style={px({ left, top: below ? top + cell + 8 : top - 8 })} data-testid="popup" onPointerDown={(e) => e.stopPropagation()}>
      {reason && <p class="bad">{reason}</p>}
      <h4>{deviceName(d)}{rt && isManualGen(d.kind) && <span class="tag">쌓임 {rt.queue.length} / {g.stats.output_queue}</span>}</h4>
      {rt && d.kind === 'manual_assembler' && <>
        <div class="slots">{[0, 1, 2].map((k) => <span key={k}>{rt.slots[k] && <ResIcon res={rt.slots[k]} size={26} />}</span>)}
          <b>{rt.crafting ? `${RES_NAME[rt.crafting]} 조립 중` : rt.slots.length ? '재료를 더 넣기' : '재료를 끌어 넣기'}</b></div>
        <button class="make bar-only" disabled={rt.making < 0 || !g.stats.click_boost} onClick={set(() => boost(g, i))} aria-label="빨리 조립하기"><i style={{ width: `${rt.making >= 0 ? Math.min(100, rt.making * 100) : 0}%` }} /></button>
        <div class="io" data-testid="stock">대기 {rt.stock.length ? [...new Set(rt.stock)].map((r) => <span key={r}><ResIcon res={r} size={17} />{rt.stock.filter((x) => x === r).length} / {ASSEMBLER_STOCK}</span>) : <span>없음</span>}</div>
        <p>쌓임 {rt.queue.length} / {g.stats.output_queue}{rt.slots.length > 0 && s.showPalette && <button class="link" onClick={set(() => emptySlots(g, i))}>재료 비우기</button>}</p>
        {full && <p class="note">가득 쌓여 멈췄다. 출력을 보관함에 잇는다</p>}
        {/* 만들 것 고르기: 자동은 재료가 오는 대로, 고르면 그 조합법의 재료만 받는다 */}
        <div class="pick" data-testid="hand-pick">{([null, 'proton', 'neutron'] as const).map((r) => (
          <button key={r ?? 'auto'} class={(d.recipe ?? null) === r ? 'on' : ''} data-pick={r ?? 'auto'} onClick={set(() => E.setHandPick(g, p, i, r))}>
            {r ? <><ResIcon res={r} size={16} />{RES_NAME[r]}</> : '자동'}</button>))}</div>
        <p class="note">{d.recipe ? `${RES_NAME[d.recipe]}만 만든다 · 남는 쿼크는 기다린다` : `양성자 u u d · 중성자 u d d${recipeUnlocked(g.levels, 'hydrogen') ? ' · 수소 p e' : ''}`}</p>
      </>}
      {rt && d.kind === 'manual_storage' && <p>담김 {num(storeTotal(rt))} / {BASIC_STORAGE_CAP}</p>}
      {isStore(d) && <StorePorts i={i} d={d} />}
      {d.kind === 'assembler' && <div class="recipes">{RECIPE_IDS.filter((r) => canRecipe(g, r)).map((r) => (
        <button key={r} class={d.recipe === r ? 'on' : ''} data-recipe={r} title={`${RES_NAME[r]} = ${recipeText(r)}`} onClick={set(() => E.modify(g, p, i, { recipe: r }))}><ResIcon res={r} size={24} /></button>))}
        <p class="note">{d.recipe ? `${RES_NAME[d.recipe]} = ${recipeText(d.recipe)}` : '만들 것을 고르기'}</p></div>}
      {d.kind === 'void_out' && <div class="recipes">{RESOURCES.filter((r) => (g.void[r] ?? 0) > 0 || g.registered.includes(r) || d.res === r).map((r) => (
        <button key={r} class={d.res === r ? 'on' : ''} title={RES_NAME[r]} onClick={set(() => E.modify(g, p, i, { res: r }))}><ResIcon res={r} size={24} /></button>))}
        {!d.res && <p class="note">꺼낼 자원을 고르기</p>}</div>}
      {st && !d.kind.startsWith('manual') && <div class="io">
        {st.ins.map((x) => <span key={x.res}>들어옴 <ResIcon res={x.res} size={17} />{num(x.rate)}/초</span>)}
        {st.out && <span>나감 <ResIcon res={st.out.res} size={17} />{num(st.out.rate)}/초</span>}
      </div>}
      {(d.kind === 'void_in' || d.kind === 'void_out') && <p>{g.stats.void_free ? '속도 상한 없음 (베누)' : `속도 상한 ${num(g.stats.void_io_speed)}/초`}</p>}
      {main && storeBlocked(g, i) && <div class="io">{stored.slice(0, 6).map(([r, v]) => <span key={r}>보유 <ResIcon res={r} size={17} />{num(v)}</span>)}
        <button class="link" onClick={set(() => { s.dialog = { title: '보관함을 비울까요?', body: '안에 든 재료가 모두 사라집니다.', ok: '비우기', cancel: '취소', danger: true, onOk: () => emptyStore(g, i) }; })}>비우기</button></div>}
      {s.showPalette && hasOutput(d) && <>
        {outs.length > 0 && <div class="outs">{outs.slice(0, 4).map((l) => { const t = isResult(l.to) ? '결과' : KIND_NAME[grid.cells[l.to]!.kind], r = main && d.kind === 'manual_storage' ? portKind(g, l.to, l.port) : null; return (
          <span key={`${l.to},${l.port},${l.out ?? ""}`}>→ {t}{r && <ResIcon res={r} size={15} />}{<button aria-label={`${t} 연결 끊기`} title="연결 끊기" onClick={set(() => E.disconnect(g, p, l))}>×</button>}</span>); })}{outs.length > 4 && <span>외 {outs.length - 4}</span>}</div>}
      </>}
      <div class="foot">
        <small>{main && rt?.free ? '무료로 놓음' : `철거하면 ${num(E.refundOf(g, p, i))} 환불`}</small>
        {!s.zoneLevel && <button onClick={() => s.setMode({ kind: 'move', cell: i })}>옮기기</button>}
        {s.showPalette && !s.zoneLevel && <button title="회전 (R)" onClick={set(() => E.rotate(g, p, [i]))}>회전</button>}
        {s.canDemolish && <button onClick={set(() => { s.fail(E.remove(g, p, [i])); if (!E.gridAt(g, p).cells[i]) s.sel = []; })}>철거</button>}
      </div>
    </div>
  );
}

/** 우클릭한 장치의 `상세 보기` 버튼. 가로 가운데, 장치 바로 아래 — 가운데 위에 두면 양옆 포트를 가려 끌 수 없다. 눌러야 상세 패널이 열린다 */
function DetailButton({ x, y, cell, i }: { x: number; y: number; cell: number; i: number }) {
  const s = useStore(), grid = E.gridAt(s.game, s.place), c = viewCenter(dimOf(grid), i), r = flowerR(grid.cells[i]?.span);
  return <button class="detail-btn" data-testid="detail-btn" style={px({ left: x + c.x * cell, top: y + (c.y + 0.5 + r) * cell })}
    onPointerDown={(e) => e.stopPropagation()} onClick={() => { s.detail = i; s.notify(); }}>상세 보기</button>;
}

/** 구역 팝업 (UI U5.6): 이름 · 결과 꼬리표 · 공급구 자원 · 안의 장치 가격 합, 구역 복사 · 판 전체 복사 · 비우기 */
function ZonePopup({ x, y, cell, i, d }: { x: number; y: number; cell: number; i: number; d: Device }) {
  const s = useStore(), g = s.game, p = s.place, grid = E.gridAt(g, p), main = !p.path.length;
  const st = (main ? g.last : analysisOf(g, grid as never).grid).cells[i], a = analysisOf(g, d.design!);
  const cx = x + viewCenter(dimOf(grid), i).x * cell, top = y + (viewCenter(dimOf(grid), i).y - 0.5) * cell;
  const below = top < 380, left = Math.max(150, Math.min(innerWidth - 150, cx));
  const outs = links(grid).filter((l) => l.from === i), n = s.settings.notation;
  const rename = () => { s.dialog = { title: '구역 이름', input: E.zoneName(g, d), ok: '바꾸기', cancel: '취소', onOk: (t) => E.modify(g, p, i, { name: t.trim() || undefined }) }; s.notify(); };
  const fill = () => {
    const plan = E.fillPlan(g, p, i);
    if (!plan.empty && !plan.over) { s.toast('덮어쓸 칸이 없다', 'warn'); return; }
    const short = plan.fit < plan.empty + plan.over;
    s.dialog = {
      title: '판 전체 복사',
      body: `빈 칸 ${plan.empty} · 덮어쓸 칸 ${plan.over} · 비용 합 ${fmtE(plan.cost, n)}${short ? `\n에너지가 모자라 왼쪽 위부터 ${plan.fit}칸만 (비용 ${fmtE(plan.fitCost, n)})` : ''}`,
      ok: short ? `${plan.fit}칸 채우기` : '채우기', cancel: '취소',
      onOk: () => {
        const k = E.fillZones(g, p, i);
        if (!g.seen.includes('fill')) g.seen.push('fill');
        s.toast(`${E.coordName(grid.size, i)} 로 ${k}칸 · 비용 ${fmtE(plan.fitCost, n)}`);
      },
    };
    s.notify();
  };
  const clear = () => {
    const kept = main && storeBlocked(g, i) ? '\n구역 안 보관함에 든 재료도 모두 사라집니다.' : '';
    s.dialog = { title: '구역을 비울까요?', body: `안의 장치를 모두 철거하고 ${fmtE(designPrice(d.design!), n)} 을 돌려받습니다.${kept}`, ok: '비우기', cancel: '취소', danger: true, onOk: () => { s.fail(E.remove(g, p, [i], true)); s.sel = []; } };
    s.notify();
  };
  return (
    <div class={`popup panel ${below ? 'below' : ''}`} style={px({ left, top: below ? top + cell + 8 : top - 8 })} data-testid="popup" onPointerDown={(e) => e.stopPropagation()}>
      <h4><button class="name" title="눌러서 이름 바꾸기" onClick={rename}>{E.zoneName(g, d)}</button><span class="tag">{E.coordName(grid.size, i)} · {d.design!.tier}단 구역</span></h4>
      <div class="io">
        {a.outRes ? <span>결과 <ResIcon res={a.outRes} size={17} />{num(st?.out?.rate ?? a.modes[0]?.out ?? 0)}/초</span> : <span>결과로 나가는 것이 없다</span>}
        {[0, 1, 2].map((k) => d.design!.supply[k] && <span key={k}>공급 {['왼쪽', '왼아래', '왼위'][k]} <ResIcon res={d.design!.supply[k]!} size={17} /></span>)}
      </div>
      <p>안의 장치 가격 합 {num(designPrice(d.design!))}</p>
      {main && storeBlocked(g, i) && <div class="io">{(Object.entries(g.rt[i]!.store) as [Res, number][]).filter(([, v]) => v > 0).slice(0, 6).map(([r, v]) => <span key={r}>보관 <ResIcon res={r} size={17} />{num(v)}</span>)}</div>}
      <div class="warp-acts">
        <button class="primary" onClick={() => s.enter(i)}>들어가기</button>
        <button data-act="zone-copy" onClick={() => s.setMode({ kind: 'zone', src: d, from: i })}>구역 복사</button>
        <button data-act="zone-fill" onClick={fill}>판 전체 복사</button>
        {g.stats.drawer > 0 && <button data-act="zone-drawer" onClick={() => { s.dialog = { title: '설계 서랍에 넣기', input: E.zoneName(g, d), ok: '넣기', cancel: '취소', onOk: (t) => { g.drawer = [...g.drawer, { name: t.trim() || E.zoneName(g, d), design: stripCel(d.design!) }]; s.toast('설계 서랍에 넣었다'); } }; s.notify(); }}>서랍에 넣기</button>}
      </div>
      {s.showPalette && <>
        {outs.length > 0 && <div class="outs">{outs.slice(0, 4).map((l) => { const t = isResult(l.to) ? '결과' : grid.cells[l.to]!.kind === 'zone' ? E.coordName(grid.size, l.to) : KIND_NAME[grid.cells[l.to]!.kind]; return (
          <span key={`${l.to},${l.port}`}>→ {t}{<button aria-label={`${t} 연결 끊기`} title="연결 끊기" onClick={() => { E.disconnect(g, p, l); s.notify(); }}>×</button>}</span>); })}</div>}
      </>}
      <div class="foot">
        <small>비용 {num(price(d))}</small>
        {s.canDemolish && <button data-act="zone-clear" onClick={clear}>비우기</button>}
      </div>
    </div>
  );
}
const fmtE = (v: number, n: Parameters<typeof fmt>[1]) => `에너지 ${fmt(v, n)}`;

/** 여럿을 골랐을 때 */
function Many({ x, y, cell }: { x: number; y: number; cell: number }) {
  const s = useStore(), g = s.game, p = s.place, grid = E.gridAt(g, p), n = dimOf(grid);
  const xs = s.sel.map((i) => viewCenter(n, i).x), ys = s.sel.map((i) => viewCenter(n, i).y), top = y + (Math.min(...ys) - 0.5) * cell;
  const below = top < 190;
  return (
    <div class={`popup panel slim ${below ? 'below' : ''}`} data-testid="popup" style={px({ left: Math.max(150, Math.min(innerWidth - 150, x + ((Math.min(...xs) + Math.max(...xs)) / 2) * cell)), top: below ? y + (Math.max(...ys) + 0.5) * cell + 8 : top - 8 })}>
      <h4>{s.zoneLevel ? '구역' : '장치'} {s.sel.length}개</h4>
      <div class="foot">{!s.zoneLevel && <><button onClick={() => s.setMode({ kind: 'move', cell: s.sel[0], cells: s.sel })}>옮기기</button><button onClick={() => { E.rotate(g, p, s.sel); s.notify(); }}>회전</button></>}{s.canDemolish && <button onClick={() => { s.fail(E.remove(g, p, s.sel, s.zoneLevel)); s.sel = s.sel.filter((i) => E.gridAt(g, p).cells[i]); s.notify(); }}>{s.zoneLevel ? '비우기' : '철거'}</button>}</div>
    </div>
  );
}

/** 천체 조립기 팝업 (UI 11.3): 재료 게이지 · 가장 느린 재료 · 남은 시간 · 옮기기 · 천체 목록 · 철거 */
function CelPopup({ x, y, cell, i }: { x: number; y: number; cell: number; i: number }) {
  const s = useStore(), g = s.game, p = s.place, grid = E.gridAt(g, p), d = grid.cells[i]!, k = Math.min(g.cel.k, CEL_COUNT - 1), span = flowerR(d.span) * 2 + 1;
  const cx = x + viewCenter(dimOf(grid), i).x * cell, top = y + (viewCenter(dimOf(grid), i).y - span / 2) * cell;
  const below = top < 420, left = Math.max(190, Math.min(innerWidth - 190, cx)), eta = celEta(g), stuck = celBlocked(g);
  return (
    <div class={`popup panel cel-pop ${below ? 'below' : ''}`} style={px({ left, top: below ? top + span * cell + 8 : top - 8 })} data-testid="popup" onPointerDown={(e) => e.stopPropagation()}>
      <h4>천체 조립기 · {k + 1} / {CEL_COUNT}<span class="tag">{CELESTIALS[k].name}</span></h4>
      <p class="note">크기 {sizeText(k)} · 윤곽이 가운데부터 차오른다</p>
      <Gauges g={g} compact />
      <p class="eta">{eta === 0 ? '곧 완성' : Number.isFinite(eta) ? `지금 속도로 약 ${fmtTime(eta)}` : '들어오지 않는 재료가 있다'}</p>
      <p class="note">입력 3곳에 여러 재료가 섞여 들어온다. 다 찬 재료의 선만 막힌다</p>
      <div class="foot">
        {!s.zoneLevel && <button onClick={() => s.setMode({ kind: 'move', cell: i })}>옮기기</button>}
        <button onClick={() => s.openCel()}>천체 목록<kbd>J</kbd></button>
        {s.canDemolish && <button disabled={stuck} title={stuck ? '재료가 들어 있어 철거할 수 없다' : '설계도를 팔레트로 돌린다'} onClick={() => { s.fail(E.remove(g, p, [i])); s.sel = []; s.notify(); }}>철거</button>}
      </div>
      {stuck && <p class="note">재료가 들어 있어 철거할 수 없다</p>}
    </div>
  );
}
const SIDES = ['오른쪽', '오른아래', '왼아래', '왼쪽', '왼위', '오른위'];
/** 보관함 · 기초 보관함의 여섯 꼭짓점 포트: 입력 · 출력 · 없음, 출력마다 내보낼 자원 (UI 11.7) */
function StorePorts({ i, d }: { i: number; d: Device }) {
  const s = useStore(), g = s.game, p = s.place, io = ioOf(d), main = !p.path.length;
  const grid = E.gridAt(g, p), used = (k: number) => links(grid).some((l) => (l.to === i && l.port === k) || (l.from === i && l.out === k));
  const stored = main ? (Object.keys(g.rt[i]?.store ?? {}) as Res[]) : [];
  const choices = [...new Set([...stored, ...RESOURCES.filter((r) => g.registered.includes(r)), ...((d.outs ?? []).filter((r) => r) as Res[])])];
  const set = (k: number, v: Io, r: Res | null = null) => { const e = E.setIo(g, p, i, k, v, r); if (e) s.toast(e, 'warn'); s.notify(); };
  const count = (v: Io) => io.filter((x) => x === v).length;
  return (
    <div class="ports" data-testid="store-ports">
      <p class="note">포트 6 · 입력 {count('in')} · 출력 {count('out')}</p>
      {[0, 1, 2, 3, 4, 5].map((k) => (
        <div key={k} class="port-row" data-side={k}>
          <span>{SIDES[k]}</span>
          <span class="seg">{(['in', 'out', null] as Io[]).map((v) => <button key={String(v)} class={io[k] === v ? 'on' : ''} disabled={used(k) && io[k] !== v} title={used(k) && io[k] !== v ? '선을 끊어야 바꾼다' : undefined} onClick={() => set(k, v, d.outs?.[k] ?? null)}>{v === 'in' ? '입력' : v === 'out' ? '출력' : '없음'}</button>)}</span>
          {io[k] === 'out' ? <select value={d.outs?.[k] ?? ''} onChange={(e) => set(k, 'out', (e.currentTarget.value || null) as Res | null)}>
            <option value="">들어온 것</option>{choices.map((r) => <option key={r} value={r}>{RES_NAME[r]}</option>)}</select>
            : io[k] === 'in' ? <small>무엇이든 받는다</small> : <small />}
        </div>
      ))}
    </div>
  );
}
