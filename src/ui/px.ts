/** Preact 11 은 숫자 스타일에 px 를 붙이지 않는다 */
export function px(s: Record<string, number | string>): Record<string, string> {
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === 'number' ? `${v}px` : v]));
}
