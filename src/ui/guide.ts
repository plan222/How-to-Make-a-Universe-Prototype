// 초반 안내. 지금 할 일 한 줄과 강조할 곳을 정한다 (PRD 10.1). 상태를 바꾸지 않는다.
import { dimOf, isResult, links, midCell } from '../core/design';
import { nucleonCount, type Game } from '../core/game';
import { levelOf, nextCost, NODE } from '../core/tree';
import type { Store } from '../app/store';

export interface Guide {
  text: string;
  /** 강조할 칸 */
  cells?: number[];
  /** 강조할 UI: 트리 버튼 · 노드 · 팔레트 장치 · 팝업 버튼 */
  ui?: string[];
}
const cellsOf = (g: Game, ...kinds: string[]) => g.main.cells.flatMap((c, i) => (c && kinds.includes(c.kind) ? [i] : []));

export function guide(s: Store): Guide | null {
  if (s.noGuide) return null;
  const g = s.game, has = (id: string) => levelOf(g.levels, id) > 0;
  if (g.stage >= 2) return zoneGuide(s);
  if (s.view.length) return null;
  const buy = (id: string): Guide => ({ text: s.screen === 'tree' ? `‘${NODE[id].name}’ 을 눌러 해금하기` : `해금 트리를 열어 ‘${NODE[id].name}’ 해금하기`, ui: ['tree', id] });
  // 한 번 놓아 본 장치는 철거했어도 다시 놓으라고 하지 않는다
  const fresh = (kind: string) => !cellsOf(g, kind).length && !g.built.includes(kind);
  const asm = cellsOf(g, 'manual_assembler'), energy = (id: string) => nextCost(g.levels, NODE[id])![0].amount;

  if (!has('manual_quark_generator')) {
    const need = energy('manual_quark_generator');
    if (g.energy >= need) return buy('manual_quark_generator');
    if (g.wave === 1) return { text: g.loose.length ? '업쿼크(주황) 2개와 다운쿼크(파랑) 1개를 핵자 조립기로 끌어 넣기 — 양성자가 된다' : '양성자를 조립하는 중', cells: asm };
    if (g.wave === 2) return { text: g.loose.length ? '이번에는 다운쿼크(파랑) 2개와 업쿼크(주황) 1개 — 중성자가 된다' : '중성자를 조립하는 중', cells: asm };
    return { text: `양성자(업 2 · 다운 1)나 중성자(업 1 · 다운 2)를 더 조립해 에너지 모으기 — ${Math.floor(g.energy)} / ${need}`, cells: asm };
  }
  // 놓기
  for (const [kind, name] of [['manual_up', '업쿼크'], ['manual_down', '다운쿼크']] as const) {
    if (fresh(kind)) return { text: s.placing?.kind === kind ? '판의 빈 칸을 눌러 놓기' : `왼쪽에서 ${name} 수동 생성기를 골라 판에 놓기 (첫 1대 무료)`, ui: s.placing?.kind === kind ? [] : [kind] };
  }
  const ls = links(g.main);
  const to = (from: number, kind: string) => ls.some((l) => l.from === from && g.main.cells[l.to]?.kind === kind);
  const link = (from: number[], target: number[], name: string, dst: string): Guide => {
    if (s.mode?.kind === 'link') return { text: `${dst}를 누르면 이어진다`.replace('보관함를', '보관함을'), cells: target };
    return { text: `${name}를 우클릭해 나온 출력 포트를 ${dst} 입력까지 끌기`, cells: [...from, ...target] };
  };
  const gens = cellsOf(g, 'manual_up', 'manual_down');
  if (!has('basic_storage')) {
    // 지금 고른 생성기가 있으면 그것부터 안내한다
    const picked = g.main.cells[s.mode?.kind === 'link' ? s.mode.from[0] : s.sel[0]]?.kind;
    const order = [['manual_up', '업쿼크 생성기'], ['manual_down', '다운쿼크 생성기']] as const;
    for (const [kind, name] of picked === 'manual_down' ? [order[1], order[0]] : order) {
      const own = cellsOf(g, kind);
      if (asm.length && own.length && !own.some((i) => ls.some((l) => l.from === i))) return link(own, asm, name, '핵자 조립기');
    }
    const n = nucleonCount(g), need = energy('basic_storage');
    if (n >= need) return buy('basic_storage');
    return { text: `생성기를 클릭해 쿼크 만들기. 양성자 · 중성자가 ${need}개 쌓이면 기초 보관함을 연다 — ${n} / ${need}`, cells: gens };
  }
  const box = cellsOf(g, 'manual_storage');
  if (!has('quark_queue')) {
    if (fresh('manual_storage')) return { text: s.placing?.kind === 'manual_storage' ? '판의 빈 칸을 눌러 놓기' : '왼쪽에서 기초 보관함을 골라 판에 놓기 (첫 1대 무료)', ui: s.placing?.kind === 'manual_storage' ? [] : ['manual_storage'] };
    if (box.length && asm.length && !asm.some((i) => to(i, 'manual_storage'))) return link(asm, box, '핵자 조립기', '기초 보관함');
    // 클릭 강화 → 수동 쿼크 생성기 확장 (1대씩 더 무료, 그다음부터 사서 놓기) → 쿼크 대기열
    const id = !has('click_boost') ? 'click_boost' : !has('manual_quark_expand') ? 'manual_quark_expand' : 'quark_queue';
    if (has('manual_quark_expand')) {
      for (const [kind, name] of [['manual_up', '업쿼크'], ['manual_down', '다운쿼크']] as const) {
        if (cellsOf(g, kind).length < g.stats.manual_free) return { text: s.placing?.kind === kind ? '판의 빈 칸을 눌러 놓고 핵자 조립기에 잇기' : `왼쪽에서 ${name} 수동 생성기를 1대 더 놓기 (무료)`, ui: s.placing?.kind === kind ? [] : [kind] };
      }
    }
    if (g.energy >= energy(id)) return buy(id);
    const more = `에너지 ${Math.floor(g.energy)} / ${energy(id)}`;
    return has('click_boost') ? { text: `일하는 생성기와 조립기를 눌러 더 빨리 끝내기 — ${more}`, cells: [...gens, ...asm].filter((i) => g.rt[i]!.making >= 0) }
      : { text: `생성기를 클릭해 쿼크를 만들고 핵자를 조립하기 — ${more}`, cells: gens };
  }
  if (has('assembler') && fresh('assembler')) return { text: '조립기를 놓고 조합법을 고르기', ui: ['assembler'] };
  return null;
}

/** 공간 확장 2 에서만: 가운데 구역으로 판 전체 복사 → 새 결과구를 구역 안에서 잇기 (UI U5.7) */
function zoneGuide(s: Store): Guide | null {
  const g = s.game;
  if (g.stage !== 2) return null;
  const center = midCell(dimOf(g.main)), c = g.main.cells[center];
  if (!g.seen.includes('fill')) return s.view.length ? null : { text: '가운데 구역을 우클릭해 ‘판 전체 복사’ — 빈 구역이 한 번에 찬다', cells: [center] };
  if (c?.kind === 'zone' && !links(c.design!).some((l) => isResult(l.to))) {
    return { text: '새로 생긴 결과구는 아직 비어 있다 — 구역 안에서 결과로 이어 보자', cells: s.view.length ? [] : [center] };
  }
  return null;
}
