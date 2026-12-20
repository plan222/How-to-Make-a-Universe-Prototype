// 자원 · 조합법 · 장치 가격. 트리 노드 값은 여기가 아니라 Data/upgrade-tree.json 에 있다.

import { dimH, dimW, flatDim, hexDim, type Dim } from './hex';
export const ELEMENTS = [
  'hydrogen', 'helium', 'lithium', 'beryllium', 'boron', 'carbon', 'nitrogen', 'oxygen', 'neon',
  'magnesium', 'silicon', 'sulfur', 'argon', 'calcium', 'titanium', 'chromium', 'iron',
] as const;
/** 태양은 첫 태양을 천체로 완성한 뒤 태양 조합법으로 만드는 자원이다 (PRD 11.6) */
export const RESOURCES = ['up_quark', 'down_quark', 'electron', 'proton', 'neutron', ...ELEMENTS, 'sun'] as const;
export type Element = (typeof ELEMENTS)[number];
export type Res = (typeof RESOURCES)[number];
export type Amounts = Partial<Record<Res, number>>;

export const RES_NAME: Record<Res, string> = {
  up_quark: '업쿼크', down_quark: '다운쿼크', electron: '전자', proton: '양성자', neutron: '중성자',
  hydrogen: '수소', helium: '헬륨', lithium: '리튬', beryllium: '베릴륨', boron: '붕소', carbon: '탄소',
  nitrogen: '질소', oxygen: '산소', neon: '네온', magnesium: '마그네슘', silicon: '규소', sulfur: '황',
  argon: '아르곤', calcium: '칼슘', titanium: '타이타늄', chromium: '크로뮴', iron: '철', sun: '태양',
};
export const SYMBOL: Record<Res, string> = {
  up_quark: 'u', down_quark: 'd', electron: 'e', proton: 'p', neutron: 'n',
  hydrogen: 'H', helium: 'He', lithium: 'Li', beryllium: 'Be', boron: 'B', carbon: 'C', nitrogen: 'N',
  oxygen: 'O', neon: 'Ne', magnesium: 'Mg', silicon: 'Si', sulfur: 'S', argon: 'Ar', calcium: 'Ca',
  titanium: 'Ti', chromium: 'Cr', iron: 'Fe', sun: '☉',
};

/** 조합법: 결과물 → 재료 (PRD 8.2) */
export const RECIPES: Partial<Record<Res, Amounts>> = {
  proton: { up_quark: 2, down_quark: 1 },
  neutron: { up_quark: 1, down_quark: 2 },
  hydrogen: { proton: 1, electron: 1 },
  helium: { proton: 2, neutron: 2, electron: 2 },
  lithium: { proton: 3, neutron: 4, electron: 3 },
  beryllium: { proton: 4, neutron: 5, electron: 4 },
  boron: { proton: 5, neutron: 6, electron: 5 },
  carbon: { helium: 3 },
  nitrogen: { carbon: 1, proton: 1, neutron: 1 },
  oxygen: { carbon: 1, helium: 1 },
  neon: { oxygen: 1, helium: 1 },
  magnesium: { neon: 1, helium: 1 },
  silicon: { magnesium: 1, helium: 1 },
  sulfur: { silicon: 1, helium: 1 },
  argon: { sulfur: 1, helium: 1 },
  calcium: { argon: 1, helium: 1 },
  titanium: { calcium: 1, helium: 1 },
  chromium: { titanium: 1, helium: 1 },
  iron: { chromium: 1, helium: 1 },
  sun: { hydrogen: 1e57 },
};
export const RECIPE_IDS = Object.keys(RECIPES) as Res[];

/** 생성하는 순간 얻는 에너지 (NUMBERS 3.1) */
export const MAKE_ENERGY: Amounts = {
  proton: 1, neutron: 1, hydrogen: 5, helium: 40, lithium: 93, beryllium: 135, boron: 182, carbon: 208,
  nitrogen: 262, oxygen: 320, neon: 447, magnesium: 588, silicon: 741, sulfur: 905, argon: 1080,
  calcium: 1265, titanium: 1459, chromium: 1663, iron: 1875,
};

/** 쿼크 · 전자부터 이 자원 하나를 만들기까지 생기는 에너지 전부 (만드는 단계마다의 합). s 를 주면 에너지 증가 노드를 곱한다 */
export function chainEnergy(r: Res, s?: Stats): number {
  return (s ? energyOf(s, r) : MAKE_ENERGY[r] ?? 0) + Object.entries(RECIPES[r] ?? {}).reduce((t, [k, n]) => t + chainEnergy(k as Res, s) * n, 0);
}

export const BASIC_KINDS = [
  'manual_up', 'manual_down', 'manual_electron', 'manual_assembler', 'manual_storage',
  'gen_up', 'gen_down', 'gen_electron', 'assembler', 'void_in', 'void_out', 'storage', 'celestial',
] as const;
export type BasicKind = (typeof BASIC_KINDS)[number];
/** zone = 구역. 판을 넓힐 때 생기고 밖에서 보면 장치 하나와 같다 (PRD 6장) */
export type Kind = BasicKind | 'zone';

export const KIND_NAME: Record<Kind, string> = {
  manual_up: '업쿼크 수동 생성기', manual_down: '다운쿼크 수동 생성기', manual_electron: '전자 수동 생성기',
  manual_assembler: '핵자 조립기', manual_storage: '기초 보관함', gen_up: '업쿼크 생성기', gen_down: '다운쿼크 생성기',
  gen_electron: '전자 생성기', assembler: '조립기', void_in: '공허주머니 입구', void_out: '공허주머니 출구',
  storage: '보관함', celestial: '천체 조립기', zone: '구역',
};
export const PRICE: Record<BasicKind, number> = {
  manual_up: 20, manual_down: 20, manual_electron: 20, manual_assembler: 30, manual_storage: 30,
  gen_up: 50, gen_down: 50, gen_electron: 50, assembler: 80, void_in: 100, void_out: 100, storage: 100, celestial: 0,
};
/** 판에 산 대수마다 오르는 가격 (2026-12-19 사용자 요청, ROADMAP B114). 종류마다 따로 센다. 장치 가격 고정(price_lock)을 사면 더 오르지 않는다 */
export const PRICE_STEP: Partial<Record<BasicKind, number>> = {
  manual_up: 10, manual_down: 10, manual_electron: 10, manual_assembler: 15, gen_up: 15, gen_down: 15, gen_electron: 15,
};

/** 해당 장치를 여는 노드. 없으면 시작부터 열려 있다 */
export const KIND_NODE: Partial<Record<BasicKind, string>> = {
  manual_up: 'manual_quark_generator', manual_down: 'manual_quark_generator', manual_assembler: 'manual_quark_generator',
  manual_storage: 'basic_storage', manual_electron: 'recipe_hydrogen', gen_up: 'auto_generators', gen_down: 'auto_generators',
  gen_electron: 'auto_generators', assembler: 'assembler', void_in: 'void_pouch', void_out: 'void_pouch',
  storage: 'storage', celestial: 'celestial_assembler',
};
export const GEN_RES: Partial<Record<Kind, Res>> = {
  manual_up: 'up_quark', manual_down: 'down_quark', manual_electron: 'electron',
  gen_up: 'up_quark', gen_down: 'down_quark', gen_electron: 'electron',
};
export const isManual = (k: Kind) => k.startsWith('manual_');
export const isManualGen = (k: Kind) => isManual(k) && !!GEN_RES[k];

/** 시작 판은 한 변 5칸 육각(61칸, 양옆이 평평). 판 넓히기를 사면 한 변 7(127칸). 공간 확장 1 의 판(1단 구역)은 위아래가 평평한 육각 157칸 (17 × 13 상자) —
 *  화면이 가로로 넓어 칸이 크게 보인다 (ROADMAP B123 · B125, hex 브랜치 실험) */
export const START_DIM = hexDim(5), WIDE_DIM = hexDim(7), ZONE1_DIM = flatDim(4);
export const ZONE1_W = dimW(ZONE1_DIM), ZONE1_H = dimH(ZONE1_DIM);
/** 장치 한도에 세는 장치: 생성기 · 조립기 (수동 · 자동 모두). 물류 장치와 천체 조립기는 세지 않는다 (PRD 4.1) */
export const isLimited = (k: Kind) => GEN_RES[k] !== undefined || k === 'assembler' || k === 'manual_assembler';
/** 마지막 판 단계 (공간 확장 9) */
export const MAX_STAGE = 9;
/** N단 구역의 크기: 1단은 위아래가 평평한 육각 157칸, 그 위는 (N−1)단 구역을 한 변 N 육각으로 (2단 7 · 3단 19 · … · 9단 217, ROADMAP B124) */
export const zoneDim = (tier: number): Dim => (tier <= 1 ? ZONE1_DIM : hexDim(tier));
/** 판 단계 s 의 판 크기. 0 은 시작 판 (한 변 5 육각, 판 넓히기 뒤 한 변 7) */
export const stageDim = (s: number, wide = false): Dim => (s === 0 ? (wide ? WIDE_DIM : START_DIM) : zoneDim(s));
export const STAR_GOAL = 1e57;
export const MANUAL_TIME = 1;
export const isQuark = (r: Res | undefined) => r === 'up_quark' || r === 'down_quark';
/** 기초 보관함 한 대에 들어가는 낱개 수 */
export const BASIC_STORAGE_CAP = 1000;
/** 핵자 조립기가 조립 칸 말고 더 받아 두는 재료 수. 종류마다 따로 세어 한 종류가 자리를 다 차지하지 않는다 */
export const ASSEMBLER_STOCK = 6;
/** 낱개가 관 한 칸을 지나는 시간(초). 맞붙은 장치 사이는 이 한 번 (PRD 5.4) */
export const CELL_TIME = 0.2;
/** 클릭 강화는 이 간격보다 자주 발동하지 않는다 */
export const CLICK_INTERVAL = 0.1;
/** 처음에 차례로 나타나 떠다니는 쿼크: 양성자 → 중성자 → 자유롭게.
 *  마지막 묶음은 어떤 순서로 조립해도 3개 이상이 나와 첫 해금 5 E 에 닿는다 */
export const WAVES = [{ up_quark: 2, down_quark: 1 }, { up_quark: 1, down_quark: 2 }, { up_quark: 6, down_quark: 6 }] as const;
/** 비용에만 쓰는 이름. any_nucleon 은 양성자 · 중성자를 섞어 센다 */
export type CostRes = Res | 'energy' | 'any_nucleon';
/** 만들 때 에너지가 생기는 것. 저마다 에너지 증가 노드(energy_<자원>)가 있다 */
export const MADE = ['proton', 'neutron', ...ELEMENTS] as const;
export type Made = (typeof MADE)[number];
const ENERGY_STATS = Object.fromEntries(MADE.map((r) => [`energy_${r}`, 1])) as Record<`energy_${Made}`, number>;
export const BASE_STATS = {
  quark_production: 1, electron_production: 1, assembly_ratio: 1, carry_rate: 1, output_queue: 20, click_boost: 0, make_queue: 1, manual_quark_time: 1, auto_click: 0, auto_click_mult: 2, click_range: 1, zone_surge: 0,
  void_io_speed: 2, void_capacity: 1000, device_limit: 12, ...ENERGY_STATS,
  // 천체 보상 (PRD 11.7). 트리 노드가 아니라 만든 천체 수에서 나온다
  /** 종류마다 무료로 놓는 업 · 다운쿼크 수동 생성기 수 */
  manual_free: 1, drawer: 0,
  /** 사서 놓기: 수동 쿼크 생성기 확장 · 핵자 조립기 확장 노드. 그 전에는 무료 대수까지만 (ROADMAP B108) */
  manual_buy: 0, hand_asm_free: 1, hand_asm_buy: 0, special_zone: 0, starfall: 0, void_free: 0, comet: 0, meteor: 0, comet_time: 10, sun_recipe: 0,
};
export type Stats = typeof BASE_STATS;
/** 에너지 증가 노드까지 곱한, 하나 만들 때 생기는 에너지 */
export const energyOf = (s: Stats, r: Res): number => (MAKE_ENERGY[r] ?? 0) * ((s as Record<string, number>)[`energy_${r}`] ?? 1);
