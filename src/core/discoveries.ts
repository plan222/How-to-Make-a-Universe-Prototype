// 첫 발견 카드(UI 8.1)의 내용. 핵자 2종 + 원소 17종 = 19장.
// 설명과 역사는 실제 사실이다. 숫자를 바꿀 때는 출처를 다시 확인한다.
// 작성 규칙: 설명은 2 ~ 3문장 120자 안팎(정체 → 우주 · 별 · 생활과의 연결, 게임 규칙은 쓰지 않는다),
// 발견은 `연도 · 사람` 한 줄(고대부터 알던 원소는 "고대부터 알려짐").
// "이제 할 수 있는 것" 은 적지 않는다 — discoveryLines 가 게임 데이터에서 만든다.
import { MADE, RECIPES, RES_NAME, energyOf, type Made, type Res } from './data';
import type { Game } from './game';
import { NODES, NODE, levelOf } from './tree';

export interface Discovery {
  /** 영문 이름 */
  en: string;
  /** 핵자: 전하 / 원자: 원자번호 · 원자량 */
  charge?: string;
  z?: number;
  mass?: string;
  desc: string;
  history: string;
  /** 그림의 원자핵: 실제로 가장 흔한 동위원소 기준. 이 게임의 질량수(알파 사다리)와 다를 수 있다 (Ar · Ti · Cr · Fe) */
  p?: number;
  n?: number;
  /** 전자 껍질마다 전자 수 */
  shells?: number[];
}

export const DISCOVERIES: Record<Made, Discovery> = {
  proton: {
    en: 'Proton', charge: '+1',
    desc: '원자핵을 이루는 양전하 입자. 질량은 전자의 약 1,836배다. 원자핵에 든 양성자의 수가 그 원자가 어떤 원소인지 정한다 — 하나면 수소, 둘이면 헬륨.',
    history: '1919년 · 어니스트 러더퍼드',
  },
  neutron: {
    en: 'Neutron', charge: '0',
    desc: '전하가 없는 핵자로, 양성자보다 아주 조금 무겁다. 양성자끼리 밀어내는 힘을 버티게 해 무거운 원자핵을 붙잡아 둔다. 원자핵 밖에 홀로 두면 평균 약 15분 만에 양성자로 바뀐다.',
    history: '1932년 · 제임스 채드윅',
  },
  hydrogen: {
    en: 'Hydrogen', z: 1, mass: '1.008', p: 1, n: 0, shells: [1],
    desc: '우주에서 가장 흔한 원소로, 보통 물질을 이루는 원자의 약 90%가 수소다. 대부분 빅뱅 직후에 생겼다. 별은 중심에서 수소를 태워 헬륨으로 바꾸며 빛난다.',
    history: '1766년 · 헨리 캐번디시',
  },
  helium: {
    en: 'Helium', z: 2, mass: '4.003', p: 2, n: 2, shells: [2],
    desc: '우주에서 두 번째로 흔한 원소로, 대부분 빅뱅 때 만들어졌다. 지구보다 태양에서 먼저 찾아내 태양신 헬리오스의 이름을 얻었다. 다른 원소와 거의 반응하지 않는다.',
    history: '1868년 태양 빛에서 · 1895년 지구에서 윌리엄 램지',
  },
  lithium: {
    en: 'Lithium', z: 3, mass: '6.94', p: 3, n: 4, shells: [2, 1],
    desc: '가장 가벼운 금속으로, 물에 뜰 만큼 가볍다. 빅뱅 때 아주 조금 생겼다. 오늘날에는 휴대전화와 전기차 배터리를 채운다.',
    history: '1817년 · 요한 아우구스트 아르프베드손',
  },
  beryllium: {
    en: 'Beryllium', z: 4, mass: '9.012', p: 4, n: 5, shells: [2, 2],
    desc: '가볍고 단단한 금속. 별 속에서는 거의 만들어지지 않고, 우주를 날던 입자가 무거운 원자핵을 부술 때 생긴다. X선이 잘 통과해 X선 장비의 창으로 쓴다.',
    history: '1798년 · 루이 니콜라 보클랭',
  },
  boron: {
    en: 'Boron', z: 5, mass: '10.81', p: 5, n: 6, shells: [2, 3],
    desc: '베릴륨처럼 우주를 날던 입자가 원자핵을 부술 때 생겨 우주에 드물다. 금속과 비금속의 중간 성질을 띤다. 열에 강한 유리를 만드는 데 쓴다.',
    history: '1808년 · 게이뤼삭과 테나르, 험프리 데이비',
  },
  carbon: {
    en: 'Carbon', z: 6, mass: '12.011', p: 6, n: 6, shells: [2, 4],
    desc: '생명의 뼈대. 별 속에서 헬륨 원자핵 셋이 한꺼번에 합쳐져 생긴다. 같은 탄소가 무르고 검은 흑연도, 가장 단단한 다이아몬드도 된다.',
    history: '고대부터 알려짐',
  },
  nitrogen: {
    en: 'Nitrogen', z: 7, mass: '14.007', p: 7, n: 7, shells: [2, 5],
    desc: '지구 공기의 약 78%를 차지한다. 단백질과 DNA에 빠짐없이 들어간다. 별 속에서는 탄소 · 질소 · 산소가 돌아가며 수소를 태우는 순환 속에 쌓인다.',
    history: '1772년 · 대니얼 러더퍼드',
  },
  oxygen: {
    en: 'Oxygen', z: 8, mass: '15.999', p: 8, n: 8, shells: [2, 6],
    desc: '수소와 헬륨 다음으로 우주에 흔한 원소. 별 속에서 탄소가 헬륨 원자핵을 하나 더 붙잡아 생긴다. 지구 껍데기 무게의 절반 가까이가 산소다.',
    history: '1770년대 · 칼 빌헬름 셸레, 조지프 프리스틀리',
  },
  neon: {
    en: 'Neon', z: 10, mass: '20.180', p: 10, n: 10, shells: [2, 8],
    desc: '다른 원소와 거의 반응하지 않는 기체. 전기를 흘리면 붉은 주황빛을 내 네온사인이 되었다. 이름은 그리스어로 "새로운"이라는 뜻이다.',
    history: '1898년 · 윌리엄 램지, 모리스 트래버스',
  },
  magnesium: {
    en: 'Magnesium', z: 12, mass: '24.305', p: 12, n: 12, shells: [2, 8, 2],
    desc: '가벼운 금속으로, 불을 붙이면 눈부신 흰빛을 내며 탄다. 식물 잎의 엽록소 한가운데에 마그네슘 원자가 하나씩 들어 있다.',
    history: '1808년 · 험프리 데이비 (원소로 알아본 것은 1755년 조지프 블랙)',
  },
  silicon: {
    en: 'Silicon', z: 14, mass: '28.085', p: 14, n: 14, shells: [2, 8, 4],
    desc: '지구 껍데기에서 산소 다음으로 흔한 원소로, 모래와 바위의 주성분이다. 컴퓨터 칩의 반도체가 이 원소로 만들어진다.',
    history: '1824년 · 옌스 야코브 베르셀리우스',
  },
  sulfur: {
    en: 'Sulfur', z: 16, mass: '32.06', p: 16, n: 16, shells: [2, 8, 6],
    desc: '화산 근처에서 노란 결정으로 쌓이는 원소. 생명체의 단백질에도 들어간다. 썩은 달걀 냄새는 황이 수소와 만난 기체의 냄새다.',
    history: '고대부터 알려짐',
  },
  argon: {
    en: 'Argon', z: 18, mass: '39.95', p: 18, n: 22, shells: [2, 8, 8],
    desc: '지구 공기의 약 0.9%를 차지하는, 공기 중 세 번째로 많은 기체. 거의 반응하지 않아 그리스어로 "게으른"이라는 이름을 얻었다. 용접할 때 쇠를 공기로부터 감싼다.',
    history: '1894년 · 레일리 경, 윌리엄 램지',
  },
  calcium: {
    en: 'Calcium', z: 20, mass: '40.078', p: 20, n: 20, shells: [2, 8, 8, 2],
    desc: '뼈와 이를 단단하게 만드는 원소. 조개껍데기와 석회암도 칼슘 화합물이다. 지구 껍데기에서 다섯 번째로 흔하다.',
    history: '1808년 · 험프리 데이비',
  },
  titanium: {
    en: 'Titanium', z: 22, mass: '47.867', p: 22, n: 26, shells: [2, 8, 10, 2],
    desc: '강철만큼 강하면서 훨씬 가볍고 잘 녹슬지 않는다. 그래서 비행기와 인공 관절에 쓴다. 이름은 그리스 신화의 거인족 티탄에서 왔다.',
    history: '1791년 · 윌리엄 그레고어',
  },
  chromium: {
    en: 'Chromium', z: 24, mass: '51.996', p: 24, n: 28, shells: [2, 8, 13, 1],
    desc: '화합물이 저마다 다른 색을 띠어 그리스어 "색"에서 이름을 얻었다. 루비의 붉은빛과 에메랄드의 초록빛이 아주 적은 크로뮴에서 나온다. 녹슬지 않는 스테인리스강을 만든다.',
    history: '1797년 · 루이 니콜라 보클랭',
  },
  iron: {
    en: 'Iron', z: 26, mass: '55.845', p: 26, n: 30, shells: [2, 8, 14, 2],
    desc: '원자핵이 가장 단단하게 묶인 원소 가운데 하나라, 철보다 무거운 원소를 합쳐도 에너지가 나오지 않는다. 무거운 별의 중심에 철이 쌓이면 별은 무너져 초신성으로 터진다. 지구의 중심핵도 대부분 철이다.',
    history: '고대부터 알려짐',
  },
};

export const isMade = (r: Res): r is Made => (MADE as readonly Res[]).includes(r);
/** 발견한 순서 (1부터). 없으면 0 */
export function discoveryIndex(g: Game, r: Made): number {
  return g.registered.filter(isMade).indexOf(r) + 1;
}

/** 받침이 있으면 '을', 없으면 '를' */
export const eul = (w: string) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 ? '을' : '를'; };
/** 같은 끝말을 한 번만: ['쿼크 생산량', '전자 생산량'] → '쿼크 · 전자 생산량' */
function joinNames(names: string[]): string {
  const tails = names.map((n) => n.split(' ').pop()!);
  if (names.length > 1 && tails.every((t) => t === tails[0]) && names.every((n) => n.includes(' '))) {
    return `${names.map((n) => n.slice(0, n.lastIndexOf(' '))).join(' · ')} ${tails[0]}`;
  }
  return names.join(' · ');
}

/** "이제 할 수 있는 것": 최대 3줄, 있는 것만.
 *  1. 만들 때마다 에너지 (에너지 증가 노드 포함)
 *  2. 이 자원의 조합법 노드가 선행인, 아직 사지 않은 조합법 노드
 *  3. 이 자원을 비용으로 쓰는 가장 가까운 업그레이드 (비용이 같으면 함께) */
export function discoveryLines(g: Game, r: Made): string[] {
  const out: string[] = [], name = RES_NAME[r];
  out.push(`${name}${eul(name)} 만들 때마다 에너지 +${Math.round(energyOf(g.stats, r) * 100) / 100}`);
  const own = NODE[`recipe_${r}`];
  if (own) {
    const next = NODES.filter((n) => n.id.startsWith('recipe_') && levelOf(g.levels, n.id) < 1 && n.requires.all.some((q) => q.node === own.id));
    if (next.length) out.push(`해금 트리: ${joinNames(next.map((n) => n.name))}`);
  }
  let best = Infinity, users: string[] = [];
  for (const n of NODES) {
    const lv = levelOf(g.levels, n.id);
    const c = n.cost.find((x) => x.resource === r || (x.resource === 'any_nucleon' && (r === 'proton' || r === 'neutron')));
    if (!c) continue;
    const i = c.values.findIndex((v, k) => k >= lv && v > 0);
    if (i < 0) continue;
    const e = n.cost.find((x) => x.resource === 'energy')?.values[i] ?? 0;
    if (e < best) { best = e; users = [n.name]; } else if (e === best) users.push(n.name);
  }
  if (users.length) out.push(`${joinNames(users)} 업그레이드의 재료`);
  return out.slice(0, 3);
}

/** 이 게임의 조합: '헬륨 3', '양성자 1 + 전자 1' */
export const recipeLine = (r: Res) => Object.entries(RECIPES[r] ?? {}).map(([k, n]) => `${RES_NAME[k as Res]} ${n}`).join(' + ');
