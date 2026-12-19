import { useEffect, useState } from 'preact/hooks';
import { dimH, dimW, type Dim } from '../core/hex';

export const TOP = 68, BOTTOM = 58, LEFT = 252;
/** 판 둘레 여백(px). 구역 안도 판 전체와 같은 크기로 그린다 (ROADMAP B116) — 요약은 왼쪽, 지도는 오른쪽 빈 곳에 */
export const MARGIN_PX = 20;
/** 구역 안을 볼 때 판 옆 빈 곳에 두는 요약 · 지도 패널의 폭 */
export const SIDE_W = 200;
/** span · spanH: 판 상자의 가로 · 세로 (px) */
export interface Layout { w: number; h: number; size: Dim; cell: number; margin: number; span: number; spanH: number; x: number; y: number }
/** 지금 보는 판(가로 × 세로)이 늘 한 화면에 들어온다. 칸 크기는 판 크기에 따라 바뀐다 (UI U5.1) */
export function computeLayout(size: Dim, w = innerWidth, h = innerHeight): Layout {
  const bw = dimW(size), bh = dimH(size);
  const aw = w - LEFT - 16, ah = h - TOP - BOTTOM - 8;
  // 판 테두리가 칸 둘레 0.13 칸 밖에 그려지므로 칸이 크면 여백도 그만큼 는다
  const m = Math.max(MARGIN_PX, Math.round((0.24 * Math.min(aw, ah)) / (Math.max(bw, bh) + 0.5)));
  // 육각 판은 세로가 반 칸 더 길다 (h + 0.5). 위아래로 넘치는 반 칸씩을 여백에 더한다
  const cell = Math.max(24, Math.floor(Math.min((aw - m * 2) / (bw + 0.5), (ah - m * 2) / (bh + 0.5))));
  const span = cell * (bw + 0.5) + m * 2, spanH = cell * (bh + 0.5) + m * 2;
  return { w, h, size, cell, margin: (m + cell * 0.25) / cell, span, spanH, x: LEFT + Math.max(0, (aw - span) / 2), y: TOP + Math.max(0, (ah - spanH) / 2) };
}
export function useLayout(size: Dim): Layout {
  const [win, set] = useState(() => ({ w: innerWidth, h: innerHeight }));
  useEffect(() => { const f = () => set({ w: innerWidth, h: innerHeight }); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  return computeLayout(size, win.w, win.h);
}
