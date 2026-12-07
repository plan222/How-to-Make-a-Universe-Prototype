import { useEffect, useState } from 'preact/hooks';
import { MAIN_SIZE } from '../core/data';

export const TOP = 68, BOTTOM = 58, LEFT = 252;
export const MAIN_MARGIN = 0.28, WINDOW_MARGIN = 0.85;
export interface Layout { w: number; h: number; cell: number; x: number; y: number }
/** 판 10 × 10 이 늘 한 화면에 들어온다 (UI U5.1) */
export function computeLayout(w = innerWidth, h = innerHeight): Layout {
  const span = MAIN_SIZE + MAIN_MARGIN * 2;
  const cell = Math.max(30, Math.floor(Math.min((w - LEFT - 16) / span, (h - TOP - BOTTOM - 8) / span)));
  return { w, h, cell, x: LEFT + Math.max(0, (w - LEFT - cell * span) / 2), y: TOP + Math.max(0, (h - TOP - BOTTOM - cell * span) / 2) };
}
export function useLayout(): Layout {
  const [l, set] = useState(() => computeLayout());
  useEffect(() => { const f = () => set(computeLayout()); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  return l;
}
/** 메인 판 칸의 화면 위치 (왼쪽 위) */
export const cellXY = (l: Layout, i: number) => ({ x: l.x + (MAIN_MARGIN + (i % MAIN_SIZE)) * l.cell, y: l.y + (MAIN_MARGIN + Math.floor(i / MAIN_SIZE)) * l.cell });
