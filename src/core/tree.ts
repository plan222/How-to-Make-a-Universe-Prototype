import raw from '../../Data/upgrade-tree.json';
import { BASE_STATS, KIND_NODE, MAX_STAGE, RECIPE_IDS, RESOURCES, type BasicKind, type CostRes, type Res, type Stats } from './data';

export interface TreeNode {
  id: string;
  name: string;
  maxLevel: number;
  cost: { resource: string; values: number[] }[];
  requires: { all: { node: string; minLevel: number }[]; any: { node: string; minLevel: number }[] };
  /** values 가 있으면 레벨마다 그 값을 차례로 더한다 (value · perLevel 대신) */
  effects: { type: string; target: string; value: number; perLevel: boolean; values?: number[] }[];
  description: string;
}
export interface TreeData { resources: { id: string }[]; stats: { id: string }[]; nodes: TreeNode[] }
export type Levels = Record<string, number>;

export function validateTree(d: TreeData): string[] {
  const errors: string[] = [];
  const ids = new Set(d.nodes.map((n) => n.id));
  if (ids.size !== d.nodes.length) errors.push('노드 id 가 겹친다');
  const known = new Set<string>(['energy', 'any_nucleon', ...RESOURCES]);
  for (const n of d.nodes) {
    for (const r of [...n.requires.all, ...n.requires.any]) if (!ids.has(r.node)) errors.push(`${n.id}: 없는 선행 노드 ${r.node}`);
    for (const c of n.cost) {
      if (!known.has(c.resource)) errors.push(`${n.id}: 없는 자원 ${c.resource}`);
      if (c.values.length !== n.maxLevel) errors.push(`${n.id}: 비용 개수가 레벨 수와 다르다 (${c.resource})`);
    }
    for (const e of n.effects) {
      if (e.type !== 'unlock' && !(e.target in BASE_STATS)) errors.push(`${n.id}: 없는 수치 ${e.target}`);
      if (e.values && (e.type !== 'add' || e.values.length !== n.maxLevel)) errors.push(`${n.id}: 레벨별 값은 add 이고 레벨 수만큼이다 (${e.target})`);
    }
  }
  // 코드가 id 로 찾는 노드
  const wanted = ['click_boost', 'quark_queue', 'device_limit', ...Object.values(KIND_NODE), ...Array.from({ length: MAX_STAGE }, (_, i) => `expand_${i + 1}`),
    ...RECIPE_IDS.filter((r) => r !== 'proton' && r !== 'neutron' && r !== 'sun').map((r) => `recipe_${r}`)];
  for (const id of wanted) if (!ids.has(id)) errors.push(`코드가 쓰는 노드가 없다: ${id}`);
  return errors;
}

const data = raw as unknown as TreeData;
const errors = validateTree(data);
if (errors.length) throw new Error(`upgrade-tree.json 오류\n${errors.join('\n')}`);

export const NODES = data.nodes;
export const NODE: Record<string, TreeNode> = Object.fromEntries(NODES.map((n) => [n.id, n]));

export const levelOf = (lv: Levels, id: string) => lv[id] ?? 0;

export function requirementsMet(lv: Levels, n: TreeNode): boolean {
  const ok = (r: { node: string; minLevel: number }) => levelOf(lv, r.node) >= r.minLevel;
  return n.requires.all.every(ok) && (n.requires.any.length === 0 || n.requires.any.some(ok));
}

/** 다음 레벨 비용. 최대 레벨이면 null */
export function nextCost(lv: Levels, n: TreeNode): { res: CostRes; amount: number }[] | null {
  const l = levelOf(lv, n.id);
  if (l >= n.maxLevel) return null;
  return n.cost.map((c) => ({ res: c.resource as CostRes, amount: c.values[l] })).filter((c) => c.amount > 0);
}

export function computeStats(lv: Levels): Stats {
  const s: Stats = { ...BASE_STATS };
  for (const n of NODES) {
    const l = levelOf(lv, n.id);
    if (!l) continue;
    for (const e of n.effects) {
      if (e.type === 'unlock') continue;
      const k = e.target as keyof Stats;
      const times = e.perLevel ? l : 1;
      if (e.values) s[k] += e.values.slice(0, l).reduce((a, b) => a + b, 0);
      else if (e.type === 'add') s[k] += e.value * times;
      else if (e.type === 'multiply') s[k] *= e.value ** times;
      else throw new Error(`모르는 효과 ${e.type}`);
    }
  }
  return s;
}

export const kindUnlocked = (lv: Levels, k: BasicKind) => { const n = KIND_NODE[k]; return !n || levelOf(lv, n) > 0; };
export const recipeUnlocked = (lv: Levels, r: Res) =>
  r === 'proton' || r === 'neutron' || levelOf(lv, `recipe_${r}`) > 0;
/** 철거는 클릭 강화를 사면 열린다. 그 전에는 옮기기만 된다 */
export const canDemolish = (lv: Levels) => levelOf(lv, 'click_boost') > 0;
/** 산 공간 확장 수 = 판 단계 (PRD 6.1) */
export function stageOf(lv: Levels): number {
  let s = 0;
  while (s < MAX_STAGE && levelOf(lv, `expand_${s + 1}`) > 0) s++;
  return s;
}
export const describe = (n: TreeNode) => n.description.replace(/\{value(\d)\}/g, (_, i) => String(n.effects[Number(i) - 1]?.value ?? ''));
