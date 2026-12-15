// 천체 사슬 (PRD 11장). 순서대로 하나씩 만들고, 만들 때마다 영구 보상을 받는다. 마지막이 태양이다.
import type { Amounts, Res } from './data';

/** 천체 조립기의 크기: 칸(1단 화면 안에서 k × k) 또는 N단 구역 1칸 */
export type CelSize = { cells: number } | { zone: number };
export interface Celestial {
  id: string;
  name: string;
  /** 계층과 순서. 정식 버전에서 성단 · 은하도 같은 꼴로 이어진다 (PRD 13.6) */
  tier: number;
  /** 원자(빅뱅은 핵자) 수 = 목표량 */
  atoms: number;
  /** 재료의 원자 개수 비율 */
  ratio: Amounts;
  size: CelSize;
  /** 보상 한 줄 (목록 · 카드) */
  reward: string;
  /** 카드 문구: 질량 · 실제 설명 · 인류의 관측 */
  mass: string;
  desc: string;
  seen: string;
}

export const CELESTIALS: readonly Celestial[] = [
  { id: 'bigbang', name: '빅뱅 3분', tier: 1, atoms: 80, ratio: { proton: 7, neutron: 1 }, size: { cells: 1 }, reward: '수동 쿼크 생성기 종류마다 2대까지 무료',
    mass: '우주가 생긴 지 약 3분', desc: '뜨거운 우주가 식으며 양성자와 중성자가 처음 엉겨 붙었다. 이때 양성자 7개에 중성자 1개 꼴로 남았고, 지금 우주의 수소와 헬륨은 대부분 이 몇 분 동안 생겼다.', seen: '1948년 · 랄프 앨퍼와 조지 가모프가 빅뱅 핵합성을 계산하다' },
  { id: 'firstlight', name: '첫 빛', tier: 1, atoms: 1e3, ratio: { hydrogen: 1 }, size: { cells: 1 }, reward: '클릭 가속 자동화',
    mass: '우주가 생긴 지 약 38만 년', desc: '식은 우주에서 전자가 원자핵에 붙잡혀 수소 원자가 되었다. 빛이 처음으로 멀리 나아갈 수 있게 되었고, 그 빛이 지금도 하늘 전체에서 오는 우주배경복사다.', seen: '1965년 · 아노 펜지어스와 로버트 윌슨이 우주배경복사를 발견하다' },
  { id: 'gascloud', name: '가스 구름', tier: 1, atoms: 1e6, ratio: { hydrogen: 12, helium: 1 }, size: { cells: 2 }, reward: '조립 비율 I',
    mass: '짙은 분자 구름 약 1 cm³', desc: '별과 별 사이에는 수소와 헬륨으로 된 차가운 기체 구름이 떠 있다. 짙은 곳이 제 무게로 무너지면 그 안에서 별이 태어난다.', seen: '1951년 · 성간 수소가 내는 21cm 전파가 처음 잡히다' },
  { id: 'dust', name: '우주 먼지', tier: 1, atoms: 1e11, ratio: { carbon: 1 }, size: { cells: 2 }, reward: '설계 서랍 + 원소 에너지 (He ~ C)',
    mass: '약 2 × 10⁻¹⁵ kg', desc: '늙은 별이 내뿜은 탄소가 식어 뭉친 아주 작은 알갱이. 1마이크로미터도 되지 않지만, 서로 달라붙으며 행성의 씨앗이 된다.', seen: '1930년 · 로버트 트럼플러가 별빛을 가리는 성간 먼지를 밝히다' },
  { id: 'snowflake', name: '눈송이', tier: 1, atoms: 1e17, ratio: { hydrogen: 2, oxygen: 1 }, size: { cells: 3 }, reward: '특화 구역 + 원소 에너지 (N · O · Ne)',
    mass: '약 1 µg', desc: '작은 눈 결정 하나. 물 분자가 육각형으로 쌓이며 여섯 방향으로 가지를 뻗는다. 같은 모양은 둘도 없다.', seen: '1885년 · 윌슨 벤틀리가 눈 결정을 처음 사진으로 남기다' },
  { id: 'pebble', name: '조약돌', tier: 1, atoms: 1e23, ratio: { oxygen: 2, silicon: 1 }, size: { cells: 3 }, reward: '별똥별 + 원소 에너지 (Mg · Si)',
    mass: '약 3 g', desc: '냇가의 작은 돌. 대부분 규소와 산소가 단단히 엮인 석영이다. 지구 껍데기의 거의 절반이 산소, 4분의 1이 규소다.', seen: '약 330만 년 전 · 사람이 처음 돌을 깨 도구를 만들다' },
  { id: 'rock', name: '1m 바위', tier: 1, atoms: 1e29, ratio: { oxygen: 4, magnesium: 2, silicon: 1 }, size: { cells: 4 }, reward: '조립 비율 II + 원소 에너지 (S · Ar)',
    mass: '약 3 × 10³ kg', desc: '지름 1m 의 바위. 갓 생긴 태양계에서는 이런 바위들이 부딪치고 뭉치며 행성으로 자랐다.', seen: '1969년 · 빅토르 사프로노프가 미행성이 뭉쳐 행성이 되는 과정을 정리하다' },
  { id: 'bennu', name: '소행성 베누', tier: 1, atoms: 1e36, ratio: { oxygen: 8, carbon: 1, magnesium: 1, silicon: 1 }, size: { zone: 1 }, reward: '공허주머니 상한 해제 — 벽에서 해방',
    mass: '7.3 × 10¹⁰ kg', desc: '지름 약 490m 의 탄소질 소행성. 자갈과 바위가 느슨하게 뭉친 더미로, 태양계가 생길 때의 재료를 거의 그대로 간직했다.', seen: '2023년 · 오시리스-렉스가 베누의 표본을 지구로 가져오다' },
  { id: 'halley', name: '핼리 혜성', tier: 1, atoms: 1e40, ratio: { hydrogen: 10, oxygen: 6, carbon: 1 }, size: { zone: 2 }, reward: '혜성 통과 (76초마다)',
    mass: '2.2 × 10¹⁴ kg', desc: '얼음과 먼지가 뭉친 지름 약 15km 의 핵이 76년쯤마다 태양 가까이 돌아온다. 태양에 다가가면 얼음이 증발해 긴 꼬리를 끈다.', seen: '1758년 · 에드먼드 핼리가 예측한 귀환이 확인되다' },
  { id: 'psyche', name: '프시케', tier: 1, atoms: 1e44, ratio: { iron: 1 }, size: { zone: 3 }, reward: '원소 에너지 (Ca ~ Fe)',
    mass: '2.3 × 10¹⁹ kg', desc: '지름 약 220km 의 금속 소행성. 부서진 원시 행성의 철 핵이 드러난 것일지도 모른다.', seen: '1852년 · 안니발레 데 가스파리스가 발견하다' },
  { id: 'moon', name: '달', tier: 1, atoms: 1e48, ratio: { oxygen: 6, silicon: 2, magnesium: 1, calcium: 1 }, size: { zone: 4 }, reward: '클릭 가속 시간 ×2',
    mass: '7.3 × 10²² kg', desc: '지구의 하나뿐인 위성. 젊은 지구에 화성만 한 천체가 부딪쳐 튀어 나간 조각이 뭉쳐 생겼다고 본다. 밀물과 썰물을 일으킨다.', seen: '1969년 · 아폴로 11호가 사람을 달에 내려놓다' },
  { id: 'earth', name: '지구', tier: 1, atoms: 1e50, ratio: { oxygen: 3, magnesium: 1, silicon: 1, iron: 1 }, size: { zone: 5 }, reward: '유성우',
    mass: '6.0 × 10²⁴ kg', desc: '철 핵 위를 암석이 감싼 세 번째 행성. 물과 대기를 가진, 지금까지 알려진 유일한 생명의 집이다.', seen: '기원전 240년경 · 에라토스테네스가 지구의 둘레를 재다' },
  { id: 'jupiter', name: '목성', tier: 1, atoms: 1e54, ratio: { hydrogen: 12, helium: 1 }, size: { zone: 7 }, reward: '긴 꼬리',
    mass: '1.9 × 10²⁷ kg', desc: '태양계에서 가장 큰 행성. 태양처럼 대부분 수소와 헬륨이지만, 스스로 빛나는 별이 되기에는 질량이 모자랐다.', seen: '1610년 · 갈릴레오 갈릴레이가 목성의 위성 넷을 발견하다' },
  { id: 'sun', name: '태양', tier: 1, atoms: 1e57, ratio: { hydrogen: 1 }, size: { zone: 8 }, reward: '엔딩 + 태양 양산',
    mass: '2.0 × 10³⁰ kg', desc: '수소를 헬륨으로 태우며 빛나는 별. 태양계 질량의 99.8% 가 여기에 있다.', seen: '1938년 · 한스 베테가 별이 빛나는 원리(핵융합)를 밝히다' },
];
export const CEL_COUNT = CELESTIALS.length;
export const SUN = CEL_COUNT - 1;

/** 재료마다 필요한 양 = 원자 수 × 비율 몫 */
export function celNeed(k: number): Amounts {
  const c = CELESTIALS[k], total = Object.values(c.ratio).reduce((s, x) => s + x, 0), out: Amounts = {};
  for (const r in c.ratio) out[r as Res] = (c.atoms * c.ratio[r as Res]!) / total;
  return out;
}
const close = (got: number, need: number) => got >= need * (1 - 1e-9);
/** 아직 다 차지 않은 재료 */
export function celWants(k: number, got: Amounts): Res[] {
  if (k >= CEL_COUNT) return [];
  const need = celNeed(k);
  return (Object.keys(need) as Res[]).filter((r) => !close(got[r] ?? 0, need[r]!));
}
/** 칸 크기 조립기의 한 변 (구역 크기면 1) */
export const celSpan = (k: number) => { const s = CELESTIALS[k]?.size; return s && 'cells' in s ? s.cells : 1; };
/** 이 천체 조립기를 놓는 화면의 단: 칸 크기는 칸 화면(1 이하), N단 구역 크기는 N+1 */
export const celViewTier = (k: number) => { const s = CELESTIALS[k].size; return 'zone' in s ? s.zone + 1 : 1; };
export const sizeText = (k: number) => { const s = CELESTIALS[k].size; return 'cells' in s ? `${s.cells}×${s.cells}칸` : `${s.zone}단 구역`; };
