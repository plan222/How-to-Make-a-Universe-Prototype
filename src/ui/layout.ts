import { useEffect, useState } from 'preact/hooks';

export const TOP = 68, BOTTOM = 58, LEFT = 252;
/** 판 둘레 여백(px). 구역 안을 볼 때는 테두리 포트 화살표가 들어갈 자리가 더 든다 */
export const MARGIN_PX = 20, PORT_PX = 64;
/** 구역 안을 볼 때 판 아래 요약 줄 높이 (UI 6장) */
export const ZONE_BAR = 64;
export interface Layout { w: number; h: number; size: number; cell: number; margin: number; span: number; x: number; y: number }
/** 지금 보는 판(size × size)이 늘 한 화면에 들어온다. 칸 크기는 판 크기에 따라 바뀐다 (UI U5.1) */
export function computeLayout(size: number, ports: boolean, w = innerWidth, h = innerHeight): Layout {
  const aw = w - LEFT - 16, ah = h - TOP - BOTTOM - 8 - (ports ? ZONE_BAR : 0);
  // 판 테두리가 칸 둘레 0.13 칸 밖에 그려지므로 칸이 크면 여백도 그만큼 는다
  const m = Math.max(ports ? PORT_PX : MARGIN_PX, Math.round((0.24 * Math.min(aw, ah)) / (size + 0.5)));
  // 육각 판은 세로가 반 칸 더 길다 (n + 0.5). 위아래로 넘치는 반 칸씩을 여백에 더한다
  const cell = Math.max(24, Math.floor((Math.min(aw, ah) - m * 2) / (size + 0.5))), span = cell * (size + 0.5) + m * 2;
  return { w, h, size, cell, margin: (m + cell * 0.25) / cell, span, x: LEFT + Math.max(0, (aw - span) / 2), y: TOP + Math.max(0, (ah - span) / 2) };
}
export function useLayout(size: number, ports: boolean): Layout {
  const [win, set] = useState(() => ({ w: innerWidth, h: innerHeight }));
  useEffect(() => { const f = () => set({ w: innerWidth, h: innerHeight }); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  return computeLayout(size, ports, win.w, win.h);
}
