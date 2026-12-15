import { GEN_RES, SYMBOL, type Res } from '../core/data';
import type { Device } from '../core/design';

/** 자원 색은 모든 화면에서 같다 (UI U7.1, 헬륨 이후는 ROADMAP B4) */
export const RES_COLOR: Record<Res, string> = {
  up_quark: '#ff9a2e', down_quark: '#3d8bff', electron: '#a56bff', proton: '#ff4d5a', neutron: '#9aa7b8', hydrogen: '#5fd4ff',
  helium: '#7df0c4', lithium: '#f08ad6', beryllium: '#8fd14f', boron: '#cf9a78', carbon: '#7486a8', nitrogen: '#2fb8a6',
  oxygen: '#f2809e', neon: '#cdf75a', magnesium: '#b4dca0', silicon: '#cdb58e', sulfur: '#b5c437', argon: '#6fe3d8',
  calcium: '#e6e0cf', titanium: '#8e9ad6', chromium: '#c27ae0', iron: '#c0705a', sun: '#ffc04a',
};
export const ENERGY_COLOR = '#ffd84a';
export const SUN_COLOR = '#ffc04a';

export type RGB = [number, number, number];
const cache = new Map<string, RGB>();
export function rgb(hex: string): RGB {
  let v = cache.get(hex);
  if (!v) cache.set(hex, (v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB));
  return v;
}

/** 셰이더의 아이콘 번호 */
export const ICON = { none: 0, cube: 1, electron: 2, atoms: 3, storage: 4, voidIn: 5, voidOut: 6, star: 7, grid: 8, sphere: 9, hydrogen: 10, chip: 11 } as const;
export function resIcon(r: Res): number {
  if (r === 'up_quark' || r === 'down_quark') return ICON.cube;
  if (r === 'electron') return ICON.electron;
  if (r === 'proton' || r === 'neutron') return ICON.sphere;
  if (r === 'sun') return ICON.star;
  return r === 'hydrogen' ? ICON.hydrogen : ICON.chip;
}
/** 원소 기호 칩이면 그 글자 */
export const chipText = (r: Res) => (resIcon(r) === ICON.chip ? SYMBOL[r] : null);

export function deviceLook(d: Device, out: Res | null): { icon: number; color: string } {
  const gen = GEN_RES[d.kind];
  switch (d.kind) {
    case 'manual_up': case 'manual_down': case 'manual_electron': return { icon: ICON.none, color: RES_COLOR[gen!] };
    case 'gen_up': case 'gen_down': case 'gen_electron': return { icon: resIcon(gen!), color: RES_COLOR[gen!] };
    case 'manual_assembler': return { icon: ICON.atoms, color: '#38d6ff' };
    case 'assembler': return { icon: ICON.atoms, color: d.recipe ? RES_COLOR[d.recipe] : '#38d6ff' };
    case 'manual_storage': return { icon: ICON.storage, color: '#8fb4e8' };
    case 'storage': return { icon: ICON.storage, color: out ? RES_COLOR[out] : '#8fb4e8' };
    case 'void_in': return { icon: ICON.voidIn, color: '#8d7bff' };
    case 'void_out': return { icon: ICON.voidOut, color: d.res ? RES_COLOR[d.res] : '#8d7bff' };
    // 천체 실루엣은 글자 캔버스가 그린다 (UI 11.3)
    case 'celestial': return { icon: ICON.none, color: '#9fb8d8' };
    // 구역은 결과물 아이콘 · 색. 결과구가 비었으면 회색 (UI U5.6)
    case 'zone': return { icon: out ? resIcon(out) : ICON.none, color: out ? RES_COLOR[out] : '#7d8799' };
  }
}
