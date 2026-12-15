// 천체 실루엣: 원 안의 선 그림 (시안 Docs/CELESTIAL). 같은 경로를 패널(SVG)과 판(캔버스 Path2D)에서 함께 쓴다.
import { CELESTIALS } from '../core/celestial';

const C = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0z`;
/** 24 × 24 안의 선 그림 */
export const CEL_PATH: Record<string, string> = {
  bigbang: `${C(10, 10, 3)}${C(14.5, 10.5, 2.6)}${C(11.5, 14.5, 2.8)}${C(15.5, 15, 1.8)}`,
  firstlight: `M2.5 12c2.6-4 5.8-6 9.5-6s6.9 2 9.5 6c-2.6 4-5.8 6-9.5 6s-6.9-2-9.5-6z${C(12, 12, 2.8)}`,
  gascloud: 'M7 17.5h10.3a3.9 3.9 0 0 0 .7-7.7A5.9 5.9 0 0 0 6.7 9.4a4.1 4.1 0 0 0 .3 8.1z',
  dust: 'M9 6.5l6-1 3.5 4.5-1.5 5.5-5.5 2-5-3.5z',
  snowflake: 'M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M12 3l-2 2M12 3l2 2M12 21l-2-2M12 21l2-2M4.2 7.5l2.7.4M4.2 7.5l1 2.5M19.8 16.5l-2.7-.4M19.8 16.5l-1-2.5M4.2 16.5l1-2.5M4.2 16.5l2.7-.4M19.8 7.5l-1 2.5M19.8 7.5l-2.7.4',
  pebble: 'M4.5 13c0-3.6 3.6-6.5 8.2-6.5 4.2 0 6.8 2.6 6.8 5.5s-2.9 5.5-7.5 5.5S4.5 16.6 4.5 13z',
  rock: 'M5 9l6-4.5 7 2 2 6.5-4 5.5-8 .5-3.5-5.5zM5 9l6.5 3 8.5 1M11.5 12l-1.5 7.5',
  bennu: 'M12 3.5l7.5 8.5-7.5 8.5L4.5 12zM4.5 12h15',
  halley: `${C(16.5, 7.5, 3)}M14.4 9.6L4 20M13.6 7.8L3.5 14.8M16.2 10.4L9.5 20.5`,
  psyche: 'M12 4l7 4v8l-7 4-7-4V8z',
  moon: `${C(12, 12, 8)}${C(9.5, 9.5, 2)}${C(14.5, 14.5, 2.4)}${C(15, 8.5, 1)}`,
  earth: `${C(12, 12, 8)}M5 10c2.5-.5 3.5 1.5 5.5 1.5s2.5 2.5 5 2M8.5 17c1-1.6 2.6-1.8 3.8-.8M14 5.2c.4 1.4 1.8 2 3.4 1.8`,
  jupiter: `${C(12, 12, 8)}M4.5 9h15M4 12.5h16M5 15.8h14`,
  sun: `${C(12, 12, 4.2)}M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1`,
};
/** 천체 색: 빅뱅은 붉은 핵자, 태양은 금색, 나머지는 은청색 (천체 카드 색, UI 11.9) */
export const CEL_COLOR = (k: number) => (CELESTIALS[k]?.id === 'bigbang' ? '#ff7b7b' : CELESTIALS[k]?.id === 'sun' ? '#ffc04a' : '#bcd3f5');
export const CARD_COLOR = '#9fb8d8';

const paths = new Map<string, Path2D>();
/** 캔버스에 실루엣을 그린다. (x, y) 가운데, size 는 지름 */
export function drawCel(ctx: CanvasRenderingContext2D, k: number, x: number, y: number, size: number, color = CEL_COLOR(k), width = 1.5) {
  const id = CELESTIALS[k].id;
  let p = paths.get(id);
  if (!p) paths.set(id, (p = new Path2D(CEL_PATH[id])));
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2); ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.stroke(p);
  ctx.restore();
}
