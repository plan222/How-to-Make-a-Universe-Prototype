// 페이스 측정 결과를 사람이 읽는 꼴로 찍는다
/** 초 → 0:00:00, 하루가 넘으면 일, 한 해가 넘으면 년 */
export function clock(sec: number): string {
  if (!isFinite(sec)) return '∞';
  if (sec >= 365 * 86400) return `${(sec / (365 * 86400)).toPrecision(3)}년`;
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  const hms = `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return d ? `${d}일 ${hms}` : hms;
}
import { appendFileSync, mkdirSync } from 'node:fs';
/** 화면에 찍고 test-results/pace.txt 에도 남긴다 */
export function report(title: string, lines: string[]) {
  const text = `\n── ${title} ${'─'.repeat(Math.max(0, 60 - title.length))}\n${lines.join('\n')}\n`;
  process.stdout.write(text);
  mkdirSync('test-results', { recursive: true });
  appendFileSync('test-results/pace.txt', text);
}
