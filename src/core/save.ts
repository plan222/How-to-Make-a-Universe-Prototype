import { outResAt } from './analysis';
import { BASE_STATS, RESOURCES, WAVES, type Res } from './data';
import { inPorts, intern, type Design, type Device, type Grid, type Wire } from './design';
import { applyLevels, makeGame, newRuntime, nextWave, type Flight, type Game, type Loose, type Runtime } from './game';
import { NODE } from './tree';

export const SAVE_VERSION = 2;
type SavedDevice = Omit<Device, 'design'> & { design?: number };
interface SavedGrid { size: number; cells: (SavedDevice | null)[]; wires: readonly Wire[]; tier?: number; supply?: readonly (Res | null)[] }
interface Saved {
  version: number;
  /** 설계는 한 번씩만 적고 번호로 가리킨다. 안쪽 것이 먼저 온다 */
  designs: SavedGrid[];
  main: SavedGrid;
  blueprints: { id: number; name: string; design: number }[];
  rt: (Runtime | null)[];
  flights: Flight[];
  loose: Loose[];
  wave?: number;
  energy: number; levels: Record<string, number>; void: Game['void']; nextBp: number; registered: Res[]; built?: string[];
  pinned: string | null; time: number; endedAt: number | null;
}

export function serialize(g: Game): string {
  const designs: SavedGrid[] = [];
  const index = new Map<Design, number>();
  const grid = (x: Grid): SavedGrid => ({ ...x, cells: x.cells.map((c) => c && { ...c, design: c.design ? ref(c.design) : undefined }) });
  const ref = (d: Design): number => {
    let i = index.get(d);
    if (i === undefined) { const s = grid(d); i = designs.push(s) - 1; index.set(d, i); }
    return i;
  };
  const s: Saved = {
    version: SAVE_VERSION, main: grid(g.main), blueprints: g.blueprints.map((b) => ({ id: b.id, name: b.name, design: ref(b.design) })),
    designs, rt: g.rt, flights: g.flights, loose: g.loose.map((l) => ({ ...l, held: undefined })), wave: g.wave, energy: g.energy, levels: g.levels, void: g.void, nextBp: g.nextBp,
    registered: g.registered, built: g.built, pinned: g.pinned, time: g.time, endedAt: g.endedAt,
  };
  return JSON.stringify(s);
}

/** 첫 공개판 저장: 생성기를 처음부터 갖고 있었고 '연결' 을 따로 샀다 */
function upgradeV1(s: Saved) {
  const { connection, ...rest } = s.levels;
  s.levels = { ...rest, manual_quark_generator: 1, ...(connection ? { basic_storage: 1, click_boost: 1, quark_queue: 1 } : {}) };
  // 그때는 조립이 끝날 때까지 재료가 홈에 남아 있었다. 다시 조립을 시작하게 둔다
  for (const r of s.rt) if (r) r.making = -1;
  s.version = 2;
}

/** 핵자 조립기의 한 입력에 여러 종류를 이을 수 있던 저장: 나중에 이은 선을 같은 종류의 입력이나 빈 입력으로 옮긴다 */
function splitPorts(main: Grid): Grid {
  const kind = new Map<string, Res>(), used = new Set<string>(), clash: number[] = [];
  const wires = main.wires.map((w) => ({ ...w }));
  const resOf = (w: Wire) => outResAt(main, w.from, { ...BASE_STATS, voidFull: false });
  wires.forEach((w, i) => {
    if (main.cells[w.to]?.kind !== 'manual_assembler') return;
    const key = `${w.to},${w.port}`, r = resOf(w);
    if (r && (kind.get(key) ?? r) !== r) { clash.push(i); return; }
    used.add(key);
    if (r) kind.set(key, r);
  });
  for (const i of clash) {
    const w = wires[i], r = resOf(w)!, ports = inPorts(main.cells[w.to]!);
    const p = ports.find((q) => kind.get(`${w.to},${q}`) === r) ?? ports.find((q) => !used.has(`${w.to},${q}`));
    if (p === undefined) continue;
    w.port = p; used.add(`${w.to},${p}`); kind.set(`${w.to},${p}`, r);
  }
  return clash.length ? { ...main, wires } : main;
}

/** 전자 수동 생성기 노드는 수소 조합법에 합쳐졌다. 전자를 샀던 저장은 합친 노드를 가진 것으로 본다 */
function migrateLevels(lv: Record<string, number>): Record<string, number> {
  const { manual_electron_generator: e, energy_proton: p, energy_neutron: n, ...rest } = lv;
  if (e) rest.recipe_hydrogen = Math.max(1, rest.recipe_hydrogen ?? 0);
  // 양성자 · 중성자 에너지 노드는 하나로 합쳐졌다. 더 높이 산 쪽을 따른다
  if (p || n) rest.energy_nucleon = Math.max(p ?? 0, n ?? 0, rest.energy_nucleon ?? 0);
  return rest;
}

/** 읽을 수 없으면 예외를 던진다 */
export function deserialize(text: string): Game {
  const s = JSON.parse(text) as Saved;
  if (s.version === 1) upgradeV1(s);
  if (s.version !== SAVE_VERSION) throw new Error(`저장 버전이 다르다: ${s.version}`);
  if (!Number.isFinite(s.energy) || !Number.isFinite(s.time)) throw new Error('저장이 손상되었다');
  const made: Design[] = [];
  const grid = (x: SavedGrid): Grid => {
    if (x.cells.length !== x.size * x.size) throw new Error('격자 크기가 맞지 않는다');
    return {
      ...x, cells: x.cells.map((c) => {
        if (!c) return null;
        const { design, ...rest } = c;
        if (c.kind === 'warp' && !made[design!]) throw new Error('없는 설계를 가리킨다');
        return c.kind === 'warp' ? { ...rest, design: made[design!] } : (rest as Device);
      }),
    };
  };
  for (const d of s.designs) made.push(intern(grid(d) as Design));
  const main = splitPorts(grid(s.main));
  const known = new Set<string>(RESOURCES);
  const g = makeGame({
    main, rt: main.cells.map((c, i) => (c ? { ...newRuntime(), ...s.rt[i] } : null)), flights: s.flights ?? [], loose: s.loose ?? [], wave: s.wave ?? WAVES.length, energy: s.energy,
    levels: Object.fromEntries(Object.entries(migrateLevels(s.levels)).filter(([id]) => NODE[id])), void: s.void,
    blueprints: s.blueprints.map((b) => ({ id: b.id, name: b.name, design: made[b.design] })), nextBp: s.nextBp,
    registered: s.registered.filter((r) => known.has(r)), built: s.built ?? [], pinned: s.pinned && NODE[s.pinned] ? s.pinned : null, time: s.time, endedAt: s.endedAt,
  });
  // 쿼크 15개로 시작하던 개발판 저장: 남은 쿼크로 5 E 에 못 닿을 수 있어 마지막 묶음을 다시 준다
  if (s.wave === undefined && !g.levels.manual_quark_generator) { g.energy = Math.max(g.energy, 2); g.wave = WAVES.length - 1; nextWave(g); }
  applyLevels(g);
  g.events = [];
  return g;
}
