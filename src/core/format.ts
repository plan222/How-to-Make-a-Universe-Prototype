export type Notation = 'sci' | 'eng' | 'kor';
const UNITS: [number, string][] = [
  [60, '나유타'], [56, '아승기'], [52, '항하사'], [48, '극'], [44, '재'], [40, '정'], [36, '간'], [32, '구'],
  [28, '양'], [24, '자'], [20, '해'], [16, '경'], [12, '조'], [8, '억'], [4, '만'],
];
const sig3 = (x: number) => (x >= 100 ? Math.round(x).toLocaleString('en-US') : String(Number(x.toPrecision(3))));

/** 10^10 미만은 쉼표 숫자, 이상은 고른 표기 (UI 12.3 · ROADMAP B120) */
export function fmt(x: number, n: Notation = 'sci'): string {
  if (!Number.isFinite(x)) return '∞';
  if (x < 0) return `-${fmt(-x, n)}`;
  if (x < 1e-3) return '0';
  if (x < 100) return String(Number(x.toFixed(x < 10 ? 2 : 1)));
  if (Math.floor(x) < 1e10) return Math.floor(x).toLocaleString('en-US');
  if (n === 'kor') {
    for (const [e, u] of UNITS) {
      // 반올림으로 10000만 이 되는 것을 막으려고 경계를 조금 낮춘다
      if (x >= 10 ** e * 0.99995) return `${sig3(x / 10 ** e)}${u}`;
    }
  }
  const [m, e] = x.toExponential(2).split('e');
  const exp = Number(e);
  if (n === 'eng') {
    const shift = exp % 3;
    return `${(Number(m) * 10 ** shift).toFixed(2 - shift)}e${exp - shift}`;
  }
  return `${m}e${exp}`;
}
/** 구매 가격처럼 내림하면 안 되는 작은 정수 · 수량 */
export const fmtRate = (x: number, n: Notation) => `${fmt(x, n)}/초`;

/** 진행률 (0 ~ 1) → 소수 한 자리에서 내린 %. 100% 는 다 찼을 때만 쓴다 */
export function fmtPct(frac: number): string {
  if (frac >= 1 - 1e-12) return '100%';
  return `${Math.min(99.9, Math.floor(Math.max(0, frac) * 1000 + 1e-6) / 10).toFixed(1)}%`;
}
export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec > 3600 * 24 * 365) return '아주 오래';
  if (sec < 60) return `${Math.max(1, Math.ceil(sec))}초`;
  if (sec < 3600) return `${Math.ceil(sec / 60)}분`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}시간 ${Math.floor((sec % 3600) / 60)}분`;
  return `${Math.floor(sec / 86400)}일`;
}
/** "1e6" · "1,000" · "2.5만" · "3k" 를 읽는다. 못 읽으면 null */
export function parseEnergy(text: string): number | null {
  const t = text.replace(/[,\s_]/g, '').toLowerCase();
  const m = /^([0-9]*\.?[0-9]+(?:e[+-]?[0-9]+)?)(k|m|b|만|억|조)?$/.exec(t);
  if (!m) return null;
  const unit: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, 만: 1e4, 억: 1e8, 조: 1e12 };
  const v = Number(m[1]) * (m[2] ? unit[m[2]] : 1);
  return Number.isFinite(v) ? v : null;
}
