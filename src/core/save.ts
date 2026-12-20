import { RESOURCES, WAVES, type Res } from './data';
import { intern, type Design, type Device, type Grid, type Wire } from './design';
import { applyLevels, makeGame, newRuntime, newSky, type CelState, type Flight, type Game, type Loose, type Runtime, type Sky } from './game';
import { NODE } from './tree';

/** 8: 직사각 판 (8 × 6 → 12 × 9 → 16 × 12), hex-board 브랜치는 같은 버전에 육각 판(Grid.hex · Grid.flat)을 더한다 (B123 · B125 · B127). 그 전 저장은 읽지 않고 새로 시작한다 (ROADMAP 결정 11 · 13 · 14 · 15 · B109) */
export const SAVE_VERSION = 8;
type SavedDevice = Omit<Device, 'design'> & { design?: number };
interface SavedGrid { size: number; h?: number; cells: (SavedDevice | null)[]; wires: readonly Wire[]; tier?: number; supply?: readonly (Res | null)[] }
interface Saved {
  version: number;
  /** 설계는 한 번씩만 적고 번호로 가리킨다. 안쪽 것이 먼저 온다 */
  designs: SavedGrid[];
  main: SavedGrid;
  stage: number;
  rt: (Runtime | null)[];
  flights: Flight[];
  loose: Loose[];
  wave?: number;
  energy: number; levels: Record<string, number>; void: Game['void']; registered: Res[]; built?: string[]; seen?: string[]; priceLock?: Game['priceLock'];
  pinned: string | null; time: number; endedAt: number | null;
  /** 마지막으로 보던 구역 (UI U5.6) */
  view?: number[];
  cel: CelState; celAt: number[]; sky: Sky;
  /** 설계 서랍: 이름과 설계 번호 */
  drawer: { name: string; design: number }[];
}

export function serialize(g: Game, view: number[] = []): string {
  const designs: SavedGrid[] = [];
  const index = new Map<Design, number>();
  const grid = (x: Grid): SavedGrid => ({ ...x, cells: x.cells.map((c) => c && { ...c, design: c.design ? ref(c.design) : undefined }) });
  const ref = (d: Design): number => {
    let i = index.get(d);
    if (i === undefined) { const s = grid(d); i = designs.push(s) - 1; index.set(d, i); }
    return i;
  };
  const s: Saved = {
    version: SAVE_VERSION, main: grid(g.main), stage: g.stage, designs, rt: g.rt, flights: g.flights, loose: g.loose.map((l) => ({ ...l, held: undefined })), wave: g.wave,
    energy: g.energy, levels: g.levels, void: g.void, registered: g.registered, built: g.built, seen: g.seen, ...(g.priceLock ? { priceLock: g.priceLock } : {}), pinned: g.pinned, time: g.time, endedAt: g.endedAt, view,
    cel: g.cel, celAt: g.celAt, sky: g.sky, drawer: g.drawer.map((x) => ({ name: x.name, design: ref(x.design) })),
  };
  return JSON.stringify(s);
}

/** 읽을 수 없으면 예외를 던진다 */
export function deserialize(text: string): Game & { view: number[] } {
  const s = JSON.parse(text) as Saved;
  if (s.version !== SAVE_VERSION) throw new Error(`저장 버전이 다르다: ${s.version}`);
  if (!Number.isFinite(s.energy) || !Number.isFinite(s.time) || !Number.isInteger(s.stage)) throw new Error('저장이 손상되었다');
  const made: Design[] = [];
  const grid = (x: SavedGrid): Grid => {
    if (x.cells.length !== x.size * (x.h ?? x.size)) throw new Error('격자 크기가 맞지 않는다');
    return {
      ...x, cells: x.cells.map((c) => {
        if (!c) return null;
        const { design, ...rest } = c;
        if (c.kind === 'zone' && !made[design!]) throw new Error('없는 설계를 가리킨다');
        return c.kind === 'zone' ? { ...rest, design: made[design!] } : (rest as Device);
      }),
    };
  };
  for (const d of s.designs) made.push(intern(grid(d) as Design));
  const main = grid(s.main);
  const known = new Set<string>(RESOURCES);
  const g = makeGame({
    main, stage: s.stage, rt: main.cells.map((c, i) => (c ? { ...newRuntime(), ...s.rt[i] } : null)), flights: s.flights ?? [], loose: s.loose ?? [], wave: s.wave ?? WAVES.length, energy: s.energy,
    // 클릭 강화 자동화는 클릭 범위 강화 Lv.1 로 바꾼다 (B119)
    // 레벨은 노드 최대까지 (클릭 범위 강화는 2레벨에서 1레벨이 되었다, B122)
    levels: Object.fromEntries(Object.entries(s.levels.click_boost_auto && !s.levels.click_range ? { ...s.levels, click_range: 1 } : s.levels).filter(([id]) => NODE[id]).map(([id, v]) => [id, Math.min(v, NODE[id].maxLevel)])), void: s.void,
    registered: s.registered.filter((r) => known.has(r)), built: s.built ?? [], seen: s.seen ?? [], ...(s.priceLock ? { priceLock: s.priceLock } : {}), pinned: s.pinned && NODE[s.pinned] ? s.pinned : null, time: s.time, endedAt: s.endedAt,
    cel: { k: s.cel?.k ?? 0, got: s.cel?.got ?? {} }, celAt: s.celAt ?? [], sky: { ...newSky(), ...s.sky },
    drawer: (s.drawer ?? []).filter((x) => made[x.design]).map((x) => ({ name: x.name, design: made[x.design] })),
  });
  applyLevels(g);
  g.events = [];
  // 판이 바뀌어 없어진 자리는 판 전체로 돌아간다
  let view = Array.isArray(s.view) ? s.view : [], cur: Grid = g.main;
  for (let k = 0; k < view.length; k++) { const c = cur.cells[view[k]]; if (c?.kind !== 'zone') { view = view.slice(0, k); break; } cur = c.design!; }
  return Object.assign(g, { view });
}
