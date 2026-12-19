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
  celestial_assembler: [-1, 4], recipe_helium: [4, 3], recipe_nitrogen: [9, 4],
  quark_production: [5, 6], electron_production: [5, 7],
};
// 공간 확장 줄: 확장 2 부터 맨 위로 뻗는다
for (let t = 2; t <= 9; t++) POS[`expand_${t}`] = [2 + t, 1];
['lithium', 'beryllium', 'boron', 'carbon', 'oxygen', 'neon', 'magnesium', 'silicon', 'sulfur', 'argon', 'calcium', 'titanium', 'chromium', 'iron']
  .forEach((r, i) => { POS[`recipe_${r}`] = [5 + i, 3]; });
// 에너지 증가: 수소 · 핵자만 트리에 남는다 (헬륨 ~ 철은 천체 보상)
POS.energy_hydrogen = [1, 4]; POS.energy_nucleon = [-2, 4];
POS.click_range = [-1, 2];
// 클릭 가속 시간 II → 칸 전체 가속: 자동 장치 클릭 가속 오른쪽 (B121)
POS.auto_click_time = [4, 2]; POS.zone_surge = [5, 2];
// 장치 가격 고정: 자동 생성기 바로 아래 (B114)
POS.price_lock = [2, 4];
// 클릭 강화 다음 확장 둘: 수동 쿼크 생성기 확장 → 핵자 조립기 확장
POS.manual_quark_expand = [0, 4]; POS.hand_assembler_expand = [1, 5];
// 판 넓히기 사슬: 장치 한도 → 판 넓히기 → 장치 한도 II → 공간 확장 1 → 장치 한도 III
['device_limit', 'board_widen', 'device_limit_2', 'expand_1', 'device_limit_3'].forEach((id, i) => { POS[id] = [3 + i, 4]; });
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

/** 마지막 스크롤 위치와 그때 살 수 있던 노드. 다시 열면 그 자리로 돌아간다 */
let last: { l: number; t: number; open: Set<string> } | null = null;

export function TreeScreen() {
  const s = useStore(), g = s.game, [hover, setHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), grab = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const path = hover ? ancestors(hover) : null;
  useEffect(() => {
    const ready = () => NODES.filter((n) => ['ready', 'poor'].includes(nodeState(g, n.id))).map((n) => n.id);
    const el = box.current!, ids = ready();
    // 처음에는 지금 살 수 있는 쪽이 보이게 연다
    const fit = (list: string[]) => { const xs = list.map((id) => xy(id).x); if (xs.length) el.scrollLeft = Math.min(...xs.filter((x) => x >= Math.max(...xs) - 900)) - 300; };
    if (s.treeFocus) {
      // 천체 목표에서 왔으면 그 노드가 보이게 연다
      const q = xy(s.treeFocus);
      el.scrollLeft = q.x - el.clientWidth / 2 + W / 2; el.scrollTop = q.y - el.clientHeight / 2 + H / 2;
    } else if (!last) fit(ids);
    else {
      el.scrollLeft = last.l; el.scrollTop = last.t;
      // 새로 살 수 있게 된 노드가 화면 밖에 있을 때만 다시 맞춘다
      const fresh = ids.filter((id) => !last!.open.has(id));
      const seen = (id: string) => { const p = xy(id); return p.x >= el.scrollLeft && p.x + W <= el.scrollLeft + el.clientWidth && p.y >= el.scrollTop && p.y + H <= el.scrollTop + el.clientHeight; };
      if (fresh.length && !fresh.some(seen)) fit(fresh);
    }
    let at = { l: el.scrollLeft, t: el.scrollTop };
    const keep = () => { at = { l: el.scrollLeft, t: el.scrollTop }; };
    el.addEventListener('scroll', keep);
    // 닫을 때 그때 살 수 있던 노드까지 적어 둔다. 열어 둔 채 산 노드의 다음 노드는 이미 본 것이다
    return () => { el.removeEventListener('scroll', keep); last = { ...at, open: new Set(ready()) }; s.treeFocus = null; };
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
            <button key={n.id} data-node={n.id} class={`node ${st} ${path?.has(n.id) ? 'hot' : ''} ${pulse(s, n.id)} ${n.id === 'celestial_assembler' ? 'final' : ''}`} style={px({ left: p.x, top: p.y, width: W, height: H })}
              title={describe(n)} onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover(null)}
              onClick={(e) => buy(n.id, e.shiftKey && n.maxLevel > 1)} onContextMenu={(e) => { e.preventDefault(); if (cost) { g.pinned = g.pinned === n.id ? null : n.id; s.notify(); } }}>
              <b>{n.name}{n.maxLevel > 1 && <em>Lv.{lv}</em>}{g.pinned === n.id && <i>고정</i>}</b>
              <small>{describe(n)}</small>
              {g.stats.void_free > 0 && (n.id === 'void_io_speed' || n.id === 'void_capacity') ? <span class="cost done">상한 없음 (베누)</span> : cost ? <Cost list={cost.map((c) => ({ ...c, have: st === 'locked' ? undefined : have(g, c.res) }))} /> : <span class="cost done">{n.maxLevel > 1 ? '최대 레벨' : '해금함'}</span>}
            </button>
          );
        })}
      </div>
      <p class="legend">누르면 바로 산다 · Shift+클릭 살 수 있는 만큼 · 오른쪽 클릭 다음 목표로 고정 · T 닫기</p>
    </section>
  );
}
