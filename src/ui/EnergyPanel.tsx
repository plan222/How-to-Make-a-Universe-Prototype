// 에너지 조절 패널 (시험용, ROADMAP B110): 지금 에너지를 보고 바로 정하거나 더하고 곱한다. ` 키 · 설정에서 연다
import { useRef } from 'preact/hooks';
import { fmt, parseEnergy } from '../core/format';
import { nextGoal, setEnergy } from '../core/game';
import { NODE, nextCost } from '../core/tree';
import { useStore } from '../app/store';

export function EnergyPanel() {
  const s = useStore(), g = s.game, n = s.settings.notation, input = useRef<HTMLInputElement>(null);
  const apply = (v: number) => { setEnergy(g, v); s.notify(); };
  // 다음 목표 노드의 에너지 비용까지 채운다
  const goal = nextGoal(g), need = goal ? (nextCost(g.levels, NODE[goal]) ?? []).find((c) => c.res === 'energy')?.amount ?? 0 : 0;
  const submit = (e: Event) => {
    e.preventDefault();
    const v = parseEnergy(input.current!.value);
    if (v === null) { s.toast('숫자로 적는다 — 예: 5000, 1e6, 2.5만', 'warn'); return; }
    apply(v); input.current!.blur();
  };
  return (
    <div class="energy-panel panel" data-testid="energy-panel" onPointerDown={(e) => e.stopPropagation()}>
      <h3>에너지 조절<button class="x" aria-label="닫기" onClick={() => { s.energyPanel = false; s.notify(); }}>×</button></h3>
      <p class="now">지금 <b data-testid="energy-now">{fmt(g.energy, n)}</b></p>
      <form onSubmit={submit}>
        <input ref={input} data-testid="energy-input" placeholder="예: 5000 · 1e6 · 2.5만" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); input.current!.blur(); } }} />
        <button class="primary">정하기</button>
      </form>
      <div class="grid">
        {([[100, '+100'], [1e3, '+1천'], [1e4, '+1만'], [1e6, '+100만']] as const).map(([d, t]) => <button key={d} data-add={d} onClick={() => apply(g.energy + d)}>{t}</button>)}
        <button data-mul="10" onClick={() => apply(g.energy * 10)}>×10</button>
        <button data-mul="0.1" onClick={() => apply(g.energy / 10)}>÷10</button>
        <button data-set="0" onClick={() => apply(0)}>0</button>
        <button data-set="max" onClick={() => apply(1e60)}>1e60</button>
      </div>
      {goal && need > g.energy && <button class="fill" data-testid="energy-goal" onClick={() => apply(need)}>‘{NODE[goal].name}’ 에 맞추기 ({fmt(need, n)})</button>}
    </div>
  );
}
