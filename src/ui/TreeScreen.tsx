import { useEffect, useRef, useState } from 'preact/hooks';
import { NODES, NODE, describe, levelOf, nextCost } from '../core/tree';
import { buyNode, have, nodeState } from '../core/game';
import { useStore } from '../app/store';
import { Cost } from './bits';
import { pulse } from './hud';
import { px } from './px';

const COL = 206, ROW = 112, W = 176, H = 92, PAD = 28;
/** [열, 줄]. 위부터 공간 확장 줄 · 원소 줄 · 생산량 줄 (UI 9.5) */
const POS: Record<string, [number, number]> = {
  manual_quark_generator: [-3, 3], basic_storage: [-2, 3], click_boost: [-1, 3], quark_queue: [0, 3], quark_queue_v2: [1, 2], quark_production_v1: [2, 2], recipe_hydrogen: [1, 3],
  auto_generators: [2, 3], auto_click: [3, 2], auto_click_mult: [3, 1], void_pouch: [2, 5], assembler: [3, 3], void_io_speed: [3, 6], void_capacity: [3, 7], storage: [4, 5],
  assembly_ratio_1: [4, 4], expand_1: [2, 4], recipe_helium: [4, 3], recipe_nitrogen: [9, 4], assembly_ratio_2: [9, 5],
  quark_production: [5, 6], electron_production: [5, 7],
};
// 공간 확장 줄: 확장 2 부터 맨 위로 뻗는다
for (let t = 2; t <= 9; t++) POS[`expand_${t}`] = [2 + t, 1];
['lithium', 'beryllium', 'boron', 'carbon', 'oxygen', 'neon', 'magnesium', 'silicon', 'sulfur', 'argon', 'calcium', 'titanium', 'chromium', 'iron']
  .forEach((r, i) => { POS[`recipe_${r}`] = [5 + i, 3]; });
POS.star_assembler = [19, 2];
// 에너지 증가: 원소는 그 조합법 바로 위(질소는 곁가지라 오른쪽), 수소 · 핵자는 아래
['helium', 'lithium', 'beryllium', 'boron', 'carbon', 'oxygen', 'neon', 'magnesium', 'silicon', 'sulfur', 'argon', 'calcium', 'titanium', 'chromium', 'iron']
  .forEach((r) => { POS[`energy_${r}`] = [POS[`recipe_${r}`][0], 2]; });
POS.energy_nitrogen = [10, 4]; POS.energy_hydrogen = [1, 4]; POS.energy_nucleon = [-2, 4];
POS.click_boost_auto = [-1, 2]; POS.auto_click_auto = [2, 1];
// 데이터에 새 노드가 생겨도 화면에서 빠지지 않게 맨 아래에 둔다
NODES.filter((n) => !POS[n.id]).forEach((n, i) => { POS[n.id] = [6 + i, 7]; });

// 초반 안내 노드 셋이 왼쪽에 더 있다
for (const p of Object.values(POS)) p[0] += 3;

const cols = Math.max(...Object.values(POS).map((p) => p[0])) + 1, rows = Math.max(...Object.values(POS).map((p) => p[1])) + 1;
const xy = (id: string) => ({ x: PAD + POS[id][0] * COL, y: PAD + POS[id][1] * ROW });
const LINKS = NODES.flatMap((n) => [...n.requires.all, ...n.requires.any].map((r) => ({ from: r.node, to: n.id })));

function ancestors(id: string, out = new Set<string>()): Set<string> {
  if (out.has(id)) return out;
  out.add(id);
  for (const r of [...NODE[id].requires.all, ...NODE[id].requires.any]) ancestors(r.node, out);
  return out;
}

export function TreeScreen() {
  const s = useStore(), g = s.game, [hover, setHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), grab = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const path = hover ? ancestors(hover) : null;
  useEffect(() => {
    // 지금 살 수 있는 쪽이 보이게 연다
    const open = NODES.filter((n) => ['ready', 'poor'].includes(nodeState(g, n.id))).map((n) => xy(n.id).x);
    if (open.length) box.current!.scrollLeft = Math.min(...open.filter((x) => x >= Math.max(...open) - 900)) - 300;
  }, []);
  const buy = (id: string, many: boolean) => {
    let n = 0;
    while (buyNode(g, id)) { n++; if (!many) break; }
    if (!n) {
      const st = nodeState(g, id);
      s.toast(st === 'locked' ? '선행 노드를 먼저 사야 한다' : st === 'done' ? '이미 샀다' : '자원이 모자란다', 'warn');
    }
    s.notify();
  };
  return (
    <section class="full tree" ref={box} data-testid="tree"
      onWheel={(e) => { if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) && box.current!.scrollHeight <= box.current!.clientHeight + 2) box.current!.scrollLeft += e.deltaY; }}
      onPointerDown={(e) => { if ((e.target as Element).closest('.node')) return; grab.current = { x: e.clientX, y: e.clientY, l: box.current!.scrollLeft, t: box.current!.scrollTop }; }}
      onPointerMove={(e) => { const k = grab.current; if (k && e.buttons) { box.current!.scrollLeft = k.l - e.clientX + k.x; box.current!.scrollTop = k.t - e.clientY + k.y; } else grab.current = null; }}>
      <div class="sheet" style={px({ width: cols * COL + PAD * 2, height: rows * ROW + PAD })}>
        <svg width={cols * COL + PAD * 2} height={rows * ROW + PAD}>
          {LINKS.map((l) => {
            const a = xy(l.from), b = xy(l.to), x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, m = x2 - 15;
            const on = path?.has(l.to) && path.has(l.from);
            return <path key={`${l.from}-${l.to}`} class={on ? 'hot' : levelOf(g.levels, l.from) ? 'lit' : ''} d={`M${x1} ${y1}H${m}V${y2}H${x2}`} />;
          })}
        </svg>
        {NODES.map((n) => {
          const p = xy(n.id), st = nodeState(g, n.id), cost = nextCost(g.levels, n), lv = levelOf(g.levels, n.id);
          return (
            <button key={n.id} data-node={n.id} class={`node ${st} ${path?.has(n.id) ? 'hot' : ''} ${pulse(s, n.id)} ${n.id === 'star_assembler' ? 'final' : ''}`} style={px({ left: p.x, top: p.y, width: W, height: H })}
              title={describe(n)} onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover(null)}
              onClick={(e) => buy(n.id, e.shiftKey && n.maxLevel > 1)} onContextMenu={(e) => { e.preventDefault(); if (cost) { g.pinned = g.pinned === n.id ? null : n.id; s.notify(); } }}>
              <b>{n.name}{n.maxLevel > 1 && <em>Lv.{lv}</em>}{g.pinned === n.id && <i>고정</i>}</b>
              <small>{describe(n)}</small>
              {cost ? <Cost list={cost.map((c) => ({ ...c, have: st === 'locked' ? undefined : have(g, c.res) }))} /> : <span class="cost done">{n.maxLevel > 1 ? '최대 레벨' : '해금함'}</span>}
            </button>
          );
        })}
      </div>
      <p class="legend">누르면 바로 산다 · Shift+클릭 살 수 있는 만큼 · 오른쪽 클릭 다음 목표로 고정 · T 닫기</p>
    </section>
  );
}
