// 팔레트 툴팁에 쓰는 기본 장치 설명
import { ASSEMBLER_STOCK, BASIC_STORAGE_CAP, type BasicKind } from '../core/data';
import { makeTime, type Game } from '../core/game';
import { recipeUnlocked } from '../core/tree';
import { num } from './bits';

/** 한 줄 요약과 덧붙일 줄들 */
export function deviceHelp(g: Game, k: BasicKind): string[] {
  const t = (x: BasicKind) => `${num(makeTime(g, x))}초`;
  const gen = (res: string, x: BasicKind) => [`누르면 ${res} 하나를 ${t(x)}에 만든다.`, '출력을 이으면 만든 것이 그곳으로 날아간다. 우클릭하면 메뉴가 뜬다.', `만든 것은 ${g.stats.output_queue}개까지 쌓인다.`];
  const st = g.stats;
  switch (k) {
    case 'manual_up': return gen('업쿼크', k);
    case 'manual_down': return gen('다운쿼크', k);
    case 'manual_electron': return gen('전자', k);
    case 'manual_assembler': return [
      '재료 셋이 모이면 조립한다. 양성자 = u u d, 중성자 = u d d' + (recipeUnlocked(g.levels, 'hydrogen') ? ', 수소 = p e' : '') + '.',
      '누르면 조립을 빨리 끝낸다. 우클릭하면 메뉴가 뜬다.', '만드는 순간 에너지가 생긴다.', `재료는 끌어 넣거나 선으로 받는다. 조립 칸 말고도 종류마다 ${ASSEMBLER_STOCK}개까지 받아 둔다.`,
    ];
    case 'manual_storage': return [`낱개를 종류 가리지 않고 ${num(BASIC_STORAGE_CAP)}개까지 담는다.`, '출력을 이으면 받는 쪽이 필요한 것을 내보낸다.'];
    case 'gen_up': return [`업쿼크를 초당 ${num(st.quark_production)}개 저절로 만든다.`, '누르지 않아도 돈다. 출력을 조립기에 잇는다.'];
    case 'gen_down': return [`다운쿼크를 초당 ${num(st.quark_production)}개 저절로 만든다.`, '누르지 않아도 돈다. 출력을 조립기에 잇는다.'];
    case 'gen_electron': return [`전자를 초당 ${num(st.electron_production)}개 저절로 만든다.`, '수소 같은 원자를 만들 때 쓴다.'];
    case 'assembler': return ['만들 것을 고르면 재료가 들어오는 만큼 계속 조립한다.', '입력 셋, 출력 하나. 만드는 순간 에너지가 생긴다.'];
    case 'void_in': return ['들어온 것을 공허주머니에 넣는다.', st.void_free ? '속도 · 크기 상한 없음 (소행성 베누).' : `속도 상한 초당 ${num(st.void_io_speed)}개 · 주머니 크기 ${num(st.void_capacity)}.`];
    case 'void_out': return ['공허주머니에서 고른 자원을 꺼낸다.', st.void_free ? '속도 상한 없음 (소행성 베누).' : `속도 상한 초당 ${num(st.void_io_speed)}개.`];
    case 'storage': return ['들어온 것을 담고, 출력을 이으면 내보낸다.', '네 변 포트마다 입력 · 출력을 고르고, 출력마다 내보낼 자원을 고른다.', '속도와 개수 제한이 없다. 안에 재료가 있으면 철거할 수 없다.'];
    case 'celestial': return ['지금 목표 천체의 설계도. 놓는 데 에너지가 들지 않는다.', '입력 셋에 재료를 섞어 받는다. 다 차면 천체가 완성된다.'];
  }
}
