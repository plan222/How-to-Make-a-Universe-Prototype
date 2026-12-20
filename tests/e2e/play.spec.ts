import { expect, test, type Page } from '@playwright/test';
import { dimOf, outSide, outSides, portPoint, portSideOf, wireRoute, type Grid } from '../../src/core/design';
import { clickDisk, cornerDir, dim, flatDim, flowerR, hexDim, toView, viewCenter } from '../../src/core/hex';

/* eslint-disable @typescript-eslint/no-explicit-any */
const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
});
test.afterEach(() => expect(errors).toEqual([]));

const open = async (page: Page, scenario?: string) => {
  await page.goto(scenario ? `/?scenario=${scenario}` : '/'); await page.getByTestId('board').waitFor();
  // 시나리오가 아니면 켤 때 저장 슬롯을 고른다: 슬롯 1
  if (!scenario) await page.getByTestId('slot-pick').locator('[data-slot="0"] button.primary').click();
};
const boardOf = async (page: Page) => {
  const board = page.getByTestId('board'), b = (await board.boundingBox())!;
  const size = Number(await board.getAttribute('data-size')), high = Number(await board.getAttribute('data-high')), m = Number(await board.getAttribute('data-margin')), c = b.width / (size + m * 2);
  const hex = Number(await board.getAttribute('data-hex')), flat = Number(await board.getAttribute('data-flat'));
  return { b, size, high, dm: flat >= 0 ? flatDim(flat) : hex >= 0 ? hexDim(hex + 1) : dim(size, high), m, c };
};
/** 화면 좌표(판 왼쪽 위가 0, 칸 크기 1) → 화면 픽셀 */
async function atView(page: Page, x: number, y: number) { const { b, m, c } = await boardOf(page); return { x: b.x + (x + m) * c, y: b.y + (y + m) * c }; }
/** 시작 판(한 변 5 육각)의 칸은 옛 8 × 6 판 좌표로 적는다: 시작 조립기 (3, 2) 가 육각 판 가운데 (4, 4) 로 가게
 *  세 축 좌표로 옮긴다 (시나리오의 HAND_UP · HAND_DOWN · BIG_CEL 과 같은 자리). 옛 (7, 5) 하나만 판 밖이다 */
const OLD = (x: number, y: number) => { const q = x + 1, r = y - (x - (x & 1)) / 2 + 1; return [q, r + (q - (q & 1)) / 2] as const; };
/** 1단 구역 판(한 변 9 육각, 17 × 17 상자)의 칸은 옛 16 × 12 판 좌표에 (2, 3) 을 더해 적는다 — 짝수 열만큼 옮겨 모양이 같다.
 *  시나리오 auto · expand2 의 수소 줄이 (2, 3) 에서 시작한다 */
const OLD1 = (x: number, y: number) => [x + 2, y + 3] as const;
/** 판 크기에 맞는 옛 좌표 바꾸기 */
const remap = (size: number, x: number, y: number) => (size === 9 ? OLD(x, y) : size === 17 ? OLD1(x, y) : ([x, y] as const));
/** 칸 좌표 → 화면 픽셀. (x, y) 의 정수부는 칸 (열, 줄), 소수부는 그 칸 안의 자리 (0.5 가 가운데). 판 밖은 화면 좌표 그대로 */
async function at(page: Page, x: number, y: number) {
  const { size, high, dm } = await boardOf(page);
  if (x < 0 || y < 0 || x >= size || y >= high) return atView(page, x, y);
  // 9단 판도 17 × 17 상자다: 옛 좌표는 칸 화면(1단 구역 판)에서만 쓴다
  const cellBoard = await page.evaluate(() => { const s = (window as any).store; return s.game.stage - s.view.length <= 1; }); // 지금 보는 판의 단
  if (size === 9 || cellBoard) { const [cx, cy] = remap(size, Math.floor(x), Math.floor(y)); x = cx + x - Math.floor(x); y = cy + y - Math.floor(y); }
  const c = viewCenter(dm, Math.floor(y) * size + Math.floor(x));
  return atView(page, c.x + (x - Math.floor(x) - 0.5) * 0.6, c.y + (y - Math.floor(y) - 0.5) * 0.6);
}
/** 육각 판 좌표(떠다니는 쿼크) → 화면 픽셀 */
async function atHex(page: Page, x: number, y: number) { const { dm } = await boardOf(page); const v = toView(dm, { x, y }); return atView(page, v.x, v.y); }
/** 지금 보는 판 */
const gridOf = (page: Page) => page.evaluate(() => { const s = (window as any).store; let g = s.game.main; for (const k of s.view) g = g.cells[k].design; return g; }) as Promise<Grid>;
/** 출력 포트를 끌어 받을 곳에 놓아 잇는다 (UI U5.2). to 가 'result' 면 결과구 k. out 은 출력 포트 (보관함은 변) */
async function link(page: Page, from: [number, number], to: [number, number] | { result: number }, out?: number) {
  // 판 전체에서는 떠 있는 팝업을 닫는다 (구역 안에서 Esc 는 한 단 위로 간다)
  if (!(await view(page))) await page.keyboard.press('Escape');
  const g = await gridOf(page), n = g.size, [fx, fy] = (g.tier ?? 1) > 1 ? [Math.floor(from[0]), Math.floor(from[1])] : remap(n, Math.floor(from[0]), Math.floor(from[1])), i = fy * n + fx, d = g.cells[i]!;
  const side = out !== undefined ? outSide(d, out) : d.io ? outSides(d)[0] : outSide(d, 0);
  const c = viewCenter(dimOf(g), i), dir = cornerDir(side), r = 0.36 + flowerR(d.span);
  const s = await atView(page, c.x, c.y), p = await atView(page, c.x + dir.x * r, c.y + dir.y * r);
  const q = 'result' in to ? await borderAt(page, -1 - [0, 4, 5][to.result]) : await at(page, to[0], to[1]);
  // 포트는 우클릭한 장치에만 열린다
  await page.mouse.click(s.x, s.y, { button: 'right' }); await page.mouse.move(p.x, p.y, { steps: 3 }); await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 }); await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
  // 우클릭으로 고른 것을 놓는다 (팝업 · 포트가 닫힌다)
  await page.keyboard.press('Escape');
}
/** 칸 i 의 1 × 1 상자 안 (qx, qy) 자리(쌓인 낱개)를 받을 칸으로 끈다 */
async function dragItem(page: Page, i: number, qx: number, qy: number, to: [number, number]) {
  const { dm } = await boardOf(page), c = viewCenter(dm, i), p = await atView(page, c.x - 0.5 + qx, c.y - 0.5 + qy), q = await at(page, ...to);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(q.x, q.y, { steps: 8 }); await page.mouse.up();
}
/** 판 테두리 포트(공급 · 결과)의 화살표 자리 */
async function borderAt(page: Page, id: number) {
  const { dm, c } = await boardOf(page), q = toView(dm, portPoint(dm, id)), d = cornerDir(portSideOf(id)), off = 0.42 * Math.min(1, 90 / c);
  return atView(page, q.x + d.x * off, q.y + d.y * off);
}
/** 선의 가운데쯤 (우클릭해 끊는 자리) */
async function wireMid(page: Page, pick: (w: any) => boolean) {
  const g = await gridOf(page), w = g.wires.find(pick)!, path = wireRoute(g, w).map((p) => toView(dimOf(g), p));
  const k = Math.floor((path.length - 1) / 2), a = path[k], b = path[k + 1];
  return atView(page, (a.x + b.x) / 2, (a.y + b.y) / 2);
}
async function click(page: Page, x: number, y: number) { const p = await at(page, x, y); await page.mouse.click(p.x, p.y); }
/** 스페이스를 누른 채 끌면 이어서 놓는다 */
async function fillDrag(page: Page, a: [number, number], b: [number, number]) { await page.keyboard.down('Space'); await drag(page, a, b); await page.keyboard.up('Space'); }
/** 떠 있는 첫 발견 카드를 모두 닫는다 (연출은 건너뛴 것으로) */
async function closeCards(page: Page) {
  while (await page.getByTestId('discovery').count()) { await page.evaluate(() => { (window as any).store.foundSkip = true; }); await page.keyboard.press('Enter'); }
}
/** 우클릭하면 장치 가운데에 `상세 보기` 버튼만 뜬다. 그걸 눌러 상세 패널을 연다 */
async function menu(page: Page, x: number, y: number) {
  const p = await at(page, x, y); await page.mouse.click(p.x, p.y, { button: 'right' });
  const btn = page.getByTestId('detail-btn');
  if (await btn.count()) await btn.click();
}
async function drag(page: Page, a: [number, number], b: [number, number]) {
  const p = await at(page, ...a), q = await at(page, ...b);
  await page.mouse.move(p.x, p.y); await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 }); await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
}
/** 확장 연출(입력 잠김 1.5초)이 끝날 때까지 */
const expanded = (page: Page) => page.waitForTimeout(1900);
const view = (page: Page) => page.evaluate(() => (window as any).store.view.join('.'));
/** 단을 오르내리는 0.3초 전환이 끝날 때까지 */
const moved = (page: Page) => page.waitForTimeout(400);
const game = <T,>(page: Page, f: (g: any) => T) => page.evaluate(`(${f})(window.store.game)`) as Promise<T>;

test('초반 시나리오: 새 게임을 안내대로 끝까지 따라간다', async ({ page }) => {
  test.setTimeout(150_000);
  await open(page);
  const guide = page.getByTestId('guide'), popup = page.getByTestId('popup');
  await expect(page.locator('.palette')).toHaveCount(0);
  await expect(page.locator('.tools')).toHaveCount(0);
  await expect(guide).toContainText('양성자가 된다');
  const said = new Set<string>();
  const card = page.getByTestId('discovery');
  let first = true;
  // 떠다니는 쿼크를 쫓아 잡아 넣는다. 조립 중이라 자리가 없으면 다시 해 본다
  await expect.poll(async () => {
    if (first && await card.count()) {
      // 첫 양성자: 발견 카드. 뜬 직후 입력은 무시, 연출 중 입력은 건너뛰기, 그다음이 계속
      first = false;
      await expect(card).toContainText('양성자');
      await expect(card).toContainText('발견 1 / 19');
      await expect(card).toContainText('양성자를 만들 때마다 에너지 +1');
      await page.keyboard.press('Enter');
      await expect(card).toHaveCount(1);
      await page.waitForTimeout(700);
      await page.keyboard.press('Enter');
      await expect(card).toHaveClass(/skip/);
      await page.keyboard.press('Enter');
      await expect(card).toHaveCount(0);
    }
    await closeCards(page);
    const left = await game(page, (g) => {
      // 두 번째 묶음만 중성자다
      const slots = g.rt[40].slots, ups = g.wave === 2 ? 1 : 2, want = slots.filter((r: string) => r === 'up_quark').length < ups ? 'up_quark' : 'down_quark';
      const l = g.loose.find((x: any) => x.res === want);
      return { e: g.energy, x: l?.x, y: l?.y };
    });
    said.add((await guide.textContent())!);
    if (left.x !== undefined && left.e < 5) { const p = await atHex(page, left.x, left.y), q = await at(page, 3.5, 2.5); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(q.x, q.y, { steps: 8 }); await page.mouse.up(); }
    return left.e;
  }, { timeout: 40_000, intervals: [150] }).toBe(5);
  expect([...said].some((x) => x.includes('중성자가 된다'))).toBe(true);
  expect(await game(page, (g) => g.loose.length)).toBeGreaterThan(0);
  await expect(guide).toContainText('해금 트리를 열어', { timeout: 10_000 });
  // 조립기는 옮길 수만 있다
  // 핵자 조립기는 좌클릭으로 고르지 않는다. 메뉴는 우클릭
  await click(page, 3.5, 2.5);
  await expect(popup).toHaveCount(0);
  // 우클릭하면 가운데에 상세 보기 버튼만 뜬다
  { const q = await at(page, 3.5, 2.5); await page.mouse.click(q.x, q.y, { button: 'right' }); }
  await expect(page.getByTestId('detail-btn')).toBeVisible();
  await expect(popup).toHaveCount(0);
  await menu(page, 3.5, 2.5);
  await expect(page.getByTestId('detail-btn')).toHaveCount(0);
  await expect(popup.getByRole('button', { name: '철거' })).toHaveCount(0);
  await popup.getByRole('button', { name: '옮기기' }).click(); await click(page, 4.5, 2.5);
  expect(await game(page, (g) => g.main.cells[32]?.kind)).toBe('manual_assembler');

  await page.keyboard.press('t'); await page.locator('[data-node=manual_quark_generator]').click(); await page.keyboard.press('t');
  expect(await game(page, (g) => g.loose.length)).toBe(0);
  await expect(guide).toContainText('업쿼크 수동 생성기를 골라');
  await expect(page.locator('[data-kind=manual_up]')).toContainText('무료');
  await page.locator('[data-kind=manual_up]').click(); await click(page, 2.5, 1.5);
  await expect(page.locator('[data-kind=manual_up]')).toContainText('20');
  await page.locator('[data-kind=manual_down]').click(); await click(page, 2.5, 3.5);
  for (const y of [1, 3]) {
    await expect(guide).toContainText(y === 1 ? '업쿼크 생성기를 우클릭해 나온 출력 포트를 핵자 조립기 입력까지 끌기' : '다운쿼크 생성기를 우클릭해');
    await link(page, [2.5, y + 0.5], [4.5, 2.5]);
  }
  expect(await game(page, (g) => g.main.wires.length)).toBe(2);
  await menu(page, 2.5, 1.5);
  await expect(popup).toContainText('→ 핵자 조립기');
  await expect(popup.getByRole('button', { name: '만들기' })).toHaveCount(0);
  // 좌클릭은 메뉴를 닫고 바로 만든다
  await click(page, 2.5, 1.5);
  await expect(popup).toHaveCount(0);
  expect(await game(page, (g) => g.rt[21].making)).toBeGreaterThanOrEqual(0);
  // 끌어도 생성기는 움직이지 않는다
  await drag(page, [2.5, 1.5], [1.5, 0.5]);
  expect(await game(page, (g) => g.main.cells[21]?.kind)).toBe('manual_up');
  // 핵자 10개가 쌓일 때까지 두 생성기를 번갈아 누른다
  await expect.poll(async () => {
    for (const y of [1.5, 3.5]) await click(page, 2.5, y);
    return game(page, (g) => g.rt[32].queue.length);
  }, { timeout: 60_000, intervals: [300] }).toBeGreaterThanOrEqual(10);
  await expect(guide).toContainText('‘기초 보관함’ 해금하기');
  await page.keyboard.press('t'); await page.locator('[data-node=basic_storage]').click(); await page.keyboard.press('t');
  await page.locator('[data-kind=manual_storage]').click(); await click(page, 5.5, 4.5); await page.keyboard.press('Escape');
  await expect(guide).toContainText('핵자 조립기를 우클릭해');
  await link(page, [4.5, 2.5], [5.5, 4.5]);
  await game(page, (g) => { g.rt[32].queue.push('proton', 'proton'); });
  await expect.poll(() => game(page, (g) => (g.rt[60].store.proton ?? 0) + (g.rt[60].store.neutron ?? 0)), { timeout: 8000 }).toBeGreaterThan(1);

  // 확장 전에는 수동 쿼크 생성기를 더 놓지 못한다
  await expect(page.locator('[data-kind=manual_up]')).toBeDisabled();
  await page.evaluate(() => { (window as any).store.game.energy = 60; }); // 클릭 강화 10 + 수동 쿼크 생성기 확장 30 + 쿼크 대기열 증가 20
  await page.keyboard.press('t'); await page.locator('[data-node=click_boost]').click(); await page.keyboard.press('t');
  await expect(guide).toContainText('수동 쿼크 생성기 확장');
  await page.keyboard.press('t'); await page.locator('[data-node=manual_quark_expand]').click(); await page.keyboard.press('t');
  // 확장: 종류마다 1대 더 무료
  await expect(guide).toContainText('업쿼크 수동 생성기를 1대 더 놓기');
  await page.locator('[data-kind=manual_up]').click(); await click(page, 1.5, 4.5);
  await page.locator('[data-kind=manual_down]').click(); await click(page, 1.5, 5.5);
  expect(await game(page, (g) => g.energy)).toBe(20);
  await expect(page.locator('[data-kind=manual_up]')).toBeEnabled(); // 이제 사서(20) 놓는다
  await page.keyboard.press('t'); await page.locator('[data-node=quark_queue]').click(); await page.keyboard.press('t');
  await expect(guide).toHaveCount(0);
  await expect(page.locator('[data-tool=demolish]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => game(page, (g) => g.rt[39].making)).toBe(-1);
  await click(page, 2.9, 3.1);
  expect(await game(page, (g) => g.rt[39].orders)).toBe(2);
  const before = await game(page, (g) => g.rt[39].making);
  await click(page, 2.9, 3.1);
  expect((await game(page, (g) => g.rt[39].making)) - before).toBeGreaterThan(0.19);

  await page.reload();
  await page.getByTestId('slot-pick').locator('[data-slot="0"] button.primary').click();
  await expect(page.locator('.palette')).toBeVisible();
  expect(await game(page, (g) => g.main.wires.length)).toBe(3);
});

test('떠 있는 쿼크는 반 칸 안을 눌러도 잡히고, 놓친 끌기는 영역 선택이 되지 않는다', async ({ page }) => {
  await open(page);
  // 쿼크 하나를 빈 칸 가운데에 세워 둔다
  // 옛 (0, 0) 자리 = 육각 판 (1, 1) 칸 가운데
  await game(page, (g) => { const l = g.loose[0]; l.x = 1.44; l.y = 2; l.vx = 0; l.vy = 0; g.loose = [l]; });
  { const p = await atHex(page, 1.79, 2.05), q = await at(page, 3.5, 2.5); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(q.x, q.y, { steps: 8 }); await page.mouse.up(); }
  await expect.poll(() => game(page, (g) => g.loose.length)).toBe(0);
  expect(await game(page, (g) => g.rt[40].slots.length)).toBe(1);
  // 쿼크가 떠 있는 동안 빈 곳에서 조립기까지 끌어도 아무것도 고르지 않는다
  await game(page, (g) => { g.loose = [{ res: 'up_quark', x: 6.5, y: 6.5, vx: 0, vy: 0, age: 0 }]; });
  await drag(page, [0.3, 5.3], [3.5, 2.5]);
  expect(await page.evaluate(() => (window as any).store.sel.length)).toBe(0);
  await expect(page.getByTestId('popup')).toHaveCount(0);
});

test('구간 2: 팝업에서 끊고, 포트를 끌어 잇고, 트리에서 고정한다', async ({ page }) => {
  await open(page, 'connect');
  const popup = page.getByTestId('popup');
  await menu(page, 2.5, 1.5);
  await expect(popup.getByRole('button', { name: '출력 연결하기' })).toHaveCount(0);
  await popup.getByRole('button', { name: '핵자 조립기 연결 끊기' }).click();
  expect(await game(page, (g) => g.main.wires.length)).toBe(1);
  await page.keyboard.press('Escape');
  // 우클릭하면 포트가 보이고, 출력 포트를 끌어 입력에 놓으면 이어진다
  await link(page, [2.5, 1.5], [3.5, 2.5]);
  expect(await game(page, (g) => g.main.wires.length)).toBe(2);
  // 장치를 끌면 옮겨지고 선이 따라온다
  await drag(page, [3.5, 2.5], [4.5, 0.5]);
  expect(await game(page, (g) => [g.main.cells[40], g.main.cells[14]?.kind, g.main.wires.some((w: any) => w.to === 14)])).toEqual([null, 'manual_assembler', true]);
  // 공허주머니는 손 클릭 자동화 다음이고, 수소 50 이 든다
  await game(page, (g) => { g.energy = 1300; g.void.hydrogen = 50; });
  await page.keyboard.press('t');
  await page.locator('[data-node=click_range]').click();
  await page.locator('[data-node=void_pouch]').click();
  await expect(page.locator('[data-node=void_pouch]')).toHaveClass(/done/);
  await page.locator('[data-node=auto_generators]').click({ button: 'right' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.goal')).toContainText('고정한 목표');
  await expect(page.locator('.void')).toBeVisible();
});

test('구역 안에서 여러 장치를 버튼으로 결과에 잇고, 공급 자원을 고르고, 옆 구역으로 간다', async ({ page }) => {
  await open(page, 'zone2');
  // 빈 구역 A2 를 누르면 그 안으로 (2단 판은 한 변 2 육각이라 A1 은 판 밖)
  await click(page, 0.5, 1.5); await moved(page);
  expect(await view(page)).toBe('3');
  await expect(page.getByTestId('where')).toContainText('A2');
  for (const x of [1.5, 3.5]) { await page.locator('[data-kind=gen_up]').click(); await click(page, x, 1.5); }
  // 여럿을 골라 그중 하나의 출력 포트를 끌면 한꺼번에 잇는다
  await drag(page, [0.8, 0.8], [3.8, 1.8]);
  await expect(page.getByTestId('popup')).toContainText('장치 2개');
  await link(page, [1.5, 1.5], { result: 0 });
  await expect(page.getByTestId('zone-bar')).toContainText('2/초');
  await expect(page.getByTestId('zone-limit')).toContainText('장치 2 / 96');
  // 왼위 공급 화살표(공급구 2)를 눌러 전자를 받게 한다
  { const q = await borderAt(page, -4); await page.mouse.click(q.x, q.y); }
  await page.locator('[data-supply=electron]').click();
  expect(await game(page, (g) => g.main.cells[3].design.supply)).toEqual([null, null, 'electron']);
  await page.locator('.picker').getByRole('button', { name: '닫기' }).click();
  // D 는 오른쪽 옆 구역, Esc 는 한 단 위
  await page.keyboard.press('d');
  expect(await view(page)).toBe('4');
  await page.keyboard.press('Escape');
  expect(await view(page)).toBe('');
});

test('구간 3: 자동 수소 줄을 복제하지 않고 손으로 깐다', async ({ page }) => {
  await open(page, 'auto');
  // 카드는 자동이 기본이고, 같은 숫자를 한 번 더 누르거나 ▾ 로 수동을 고른다
  await page.keyboard.press('1'); await page.keyboard.press('1');
  expect(await page.evaluate(() => (window as any).store.placing.kind)).toBe('manual_up');
  await expect(page.locator('[data-card=up]')).toHaveAttribute('data-kind', 'manual_up');
  await page.locator('[data-expand=up]').click(); await page.locator('[data-variant=gen_up]').click();
  await page.keyboard.press('Escape');
  const before = await game(page, (g) => g.last.fx.energy);
  // 그냥 끌면 하나만 놓고 배치가 끝난다
  await page.locator('[data-kind=gen_up]').click();
  await drag(page, [2.5, 5.5], [3.5, 5.5]);
  expect(await game(page, (g) => [g.main.cells[140]?.kind, g.main.cells[141]])).toEqual(['gen_up', null]);
  expect(await page.evaluate(() => (window as any).store.tool)).toBe('select');
  // 스페이스를 누른 채면 이어서 놓는다
  await page.locator('[data-kind=gen_up]').click();
  await fillDrag(page, [4.5, 5.5], [5.5, 5.5]);
  expect(await page.evaluate(() => (window as any).store.tool)).toBe('place');
  await page.keyboard.press('x'); await click(page, 5.5, 5.5);
  // (옛 좌표) 업 둘(2, 5 · 4, 5) → 조립기(4, 7) 위 입력, 다운(0, 7) → 왼쪽 입력, 조립기 → 오른쪽 옆 공허주머니 입구
  await page.locator('[data-kind=gen_down]').click(); await click(page, 2.5, 7.5);
  await page.locator('[data-kind=assembler]').click(); await click(page, 4.5, 7.5);
  await page.locator('[data-kind=void_in]').click(); await click(page, 6.5, 7.5);
  await page.keyboard.press('v'); await menu(page, 4.5, 7.5);
  await page.locator('[data-recipe=proton]').click(); await page.keyboard.press('Escape');
  for (const [x, y] of [[2.5, 5.5], [4.5, 5.5], [2.5, 7.5]] as const) await link(page, [x, y], [4.5, 7.5]);
  await link(page, [4.5, 7.5], [6.5, 7.5]);
  await expect.poll(() => game(page, (g) => g.last.fx.energy)).toBeCloseTo(before + 1, 3);
  // 선은 칸을 차지하지 않는다. 선을 우클릭하면 끊긴다
  expect(await game(page, (g) => g.main.wires.every((w: any) => !('path' in w)))).toBe(true);
  const wires = await game(page, (g) => g.main.wires.length);
  { const q = await wireMid(page, (w) => w.from === 140); await page.mouse.click(q.x, q.y, { button: 'right' }); }
  expect(await game(page, (g) => g.main.wires.length)).toBe(wires - 1);
  await page.keyboard.press('x'); await click(page, 6.5, 7.5);
  expect(await game(page, (g) => g.main.cells[178])).toBeNull();
});

test('구간 4: 공간 확장 2 → 판 전체 복사 → 구역 안에서 결과로 잇기 → 구역 복사 · 비우기', async ({ page }) => {
  await open(page, 'expand2&guide=1');
  const popup = page.getByTestId('popup'), guide = page.getByTestId('guide');
  await page.keyboard.press('t'); await page.locator('[data-node=expand_2]').click();
  await expanded(page);
  await expect(page.getByTestId('board')).toHaveAttribute('data-size', '3');
  await expect(page.getByTestId('where')).toContainText('전체');
  await expect(guide).toContainText('판 전체 복사');
  // 가운데 B2 가 옛 판이다
  await menu(page, 1.5, 1.5);
  await expect(popup).toContainText('수소 구역');
  await expect(popup).toContainText('B2');
  await popup.getByRole('button', { name: '판 전체 복사' }).click();
  await expect(page.getByTestId('dialog')).toContainText('빈 칸 6');
  await page.keyboard.press('Enter');
  expect(await game(page, (g) => g.main.cells.filter((c: any) => c?.kind === 'zone').length)).toBe(7);
  await expect(guide).toContainText('결과로 이어 보자');
  // B2 안에서 수소 조립기를 결과로 잇는다
  await click(page, 1.5, 1.5); await moved(page);
  await expect(page.getByTestId('board')).toHaveAttribute('data-size', '17');
  await link(page, [4.5, 2.5], { result: 0 });
  await page.keyboard.press('Escape'); await moved(page);
  expect(await view(page)).toBe('');
  await expect(guide).toHaveCount(0);
  // 구역 복사: 고친 B2 를 A2 에 붙인다 (값이 같아 차액 0)
  const energy = await game(page, (g) => g.energy);
  await menu(page, 1.5, 1.5);
  await popup.getByRole('button', { name: '구역 복사' }).click();
  await click(page, 0.5, 1.5);
  expect(await game(page, (g) => g.main.cells[3].design === g.main.cells[4].design)).toBe(true);
  expect(await game(page, (g) => g.energy)).toBeGreaterThanOrEqual(energy);
  // 비우기: 전액 돌려받는다. 구역 안 보관함에 든 것도 사라진다고 알린다
  await menu(page, 2.5, 2.5);
  await popup.getByRole('button', { name: '비우기' }).click();
  await expect(page.getByTestId('dialog')).toContainText('보관함에 든 재료도');
  await page.keyboard.press('Enter');
  expect(await game(page, (g) => g.main.cells[8])).toBeNull();
});

test('구간 5: 6단 판에서 트리 · 원소 · 공간 확장', async ({ page }) => {
  await open(page, 'depth6');
  await page.keyboard.press('t');
  await page.locator('[data-node=expand_7]').click();
  await expanded(page);
  await expect(page.getByTestId('board')).toHaveAttribute('data-size', '13'); // 한 변 7 육각
  await page.keyboard.press('e');
  await expect(page.locator('[data-element]')).toHaveCount(17);
  await expect(page.locator('[data-element=hydrogen]')).toHaveClass(/known/);
});

test('구간 6: 태양이 완성되고 엔딩이 나온다. 그 뒤 태양 조합법이 열린다', async ({ page }) => {
  await open(page, 'star');
  await click(page, 9.5, 9.5); // 태양 설계도: 가운데 (8, 8) 의 오른쪽 아래
  await expect(page.getByTestId('star')).toContainText(/태양의 (3[7-9]|4\d)\.\d%/);
  await open(page, 'ending');
  await expect(page.getByTestId('ending')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '계속 보기' }).click();
  await expect(page.getByTestId('ending')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('태양 조합법');
  expect(await game(page, (g) => [g.cel.k, g.stats.sun_recipe])).toEqual([14, 1]);
});

test('천체: 빅뱅 3분에 낱개를 끌어 넣고, 완성하면 카드 · 보상 · 다음 설계도', async ({ page }) => {
  await open(page, 'bigbang');
  await expect(page.getByTestId('goal')).toContainText('빅뱅 3분');
  // 선을 떼어 두고 손으로 끌어 넣는다 (이어져 있으면 저절로 날아간다)
  await page.evaluate(() => { const g = (window as any).store.game; g.main = { ...g.main, wires: g.main.wires.filter((w: any) => w.to !== 41) }; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { (window as any).store.game.rt[40].queue = ['proton']; });
  const before = await game(page, (g) => g.cel.got.proton);
  await dragItem(page, 40, 0.284, 0.7, [4.5, 3.5]);
  expect(await game(page, (g) => g.cel.got.proton)).toBe(before + 1);
  await page.evaluate(() => { (window as any).store.game.cel.got = { proton: 70, neutron: 9 }; (window as any).store.game.rt[40].queue = ['neutron']; });
  await dragItem(page, 40, 0.284, 0.7, [4.5, 3.5]);
  const card = page.getByTestId('cel-card');
  await expect(card).toContainText('빅뱅 3분');
  await expect(card).toContainText('수동 쿼크 생성기 종류마다 1대 더 무료');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(page.locator('[data-card=celestial]')).toContainText('첫 빛');
  await expect(page.locator('[data-card=up]')).toContainText('무료');
  await page.keyboard.press('j');
  await expect(page.getByTestId('celestials')).toContainText('1 / 14 완성');
  await expect(page.getByTestId('cel-detail')).toContainText('첫 빛');
  await page.locator('[data-act=cel-go]').click();
  await click(page, 0.5, 3.5);
  expect(await game(page, (g) => g.main.cells[37]?.kind)).toBe('celestial');
});

test('천체: 보관함 여섯 꼭짓점 포트와 꽃모양 조립기', async ({ page }) => {
  await open(page, 'storage');
  await menu(page, 4.5, 3.5); // 보관함 (6, 6)
  const ports = page.getByTestId('store-ports');
  await expect(ports).toContainText('입력 1 · 출력 3');
  await expect(ports.locator('[data-side="1"] button', { hasText: '입력' })).toBeDisabled(); // 선이 이어진 포트
  await ports.locator('[data-side="3"] button', { hasText: '없음' }).click();
  await expect(ports).toContainText('입력 0 · 출력 3');
  // 4 × 4 조립기의 덮인 칸을 눌러도 천체 목록이 열린다
  await page.keyboard.press('Escape');
  await click(page, 7.5, 4.5);
  await expect(page.getByTestId('celestials')).toContainText('1m 바위');
});

test('지나가는 천체: 별똥별을 누르면 판 전체 10초치, 하늘 보기에서도 지나간다', async ({ page }) => {
  await open(page, 'sky');
  const star = page.locator('[data-sky=star] .head');
  await star.waitFor({ state: 'attached', timeout: 6000 });
  await page.waitForTimeout(800);
  const e = await game(page, (g) => g.energy);
  await star.click({ force: true });
  await expect(page.locator('.caught')).toContainText('판 전체 10초치');
  expect(await game(page, (g) => g.energy)).toBeGreaterThan(e);
  await page.keyboard.press('h');
  await expect(page.locator('main')).toHaveClass(/sky-view/);
  await expect(page.locator('.sky-back')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('main')).not.toHaveClass(/sky-view/);
});

test('설정: 표기 변경과 처음부터, 망가진 저장에서도 시작된다', async ({ page }) => {
  await open(page, 'depth6');
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByText('한국어 단위').click();
  await expect(page.getByTestId('energy')).toContainText('간');
  await page.evaluate(() => localStorage.setItem('how-to-make-a-universe:slot1', '{"version":1}'));
  await open(page);
  await expect(page.locator('.toast')).toContainText('저장을 읽지 못해');
  expect(await page.evaluate(() => localStorage.getItem('how-to-make-a-universe:slot1:broken'))).toBe('{"version":1}');
  errors.splice(0); // 손상을 알리는 경고는 의도한 것이다
});

test('저장 슬롯: 켤 때 고르고, 시나리오도 손으로 슬롯에 저장해 이어 한다', async ({ page }) => {
  await open(page, 'depth6');
  const energy = await game(page, (g) => g.energy);
  await page.getByRole('button', { name: '설정' }).click();
  const slots = page.getByTestId('save-slots');
  await expect(slots.locator('[data-slot="1"]')).toContainText('비어 있음');
  await slots.locator('[data-slot="1"] button').click();
  await expect(slots.locator('[data-slot="1"]')).toContainText('시나리오 depth6');
  // 슬롯 고르기 화면: 슬롯 2 를 이어 하면 시나리오에서 저장한 게임이다
  await page.getByRole('button', { name: '저장 슬롯 고르기' }).click();
  const pick = page.getByTestId('slot-pick');
  await expect(pick.locator('[data-slot="0"]')).toContainText('비어 있음');
  await pick.locator('[data-slot="1"] button.primary').click();
  await expect(pick).toHaveCount(0);
  expect(await game(page, (g) => g.energy)).toBeGreaterThanOrEqual(energy);
  expect(await page.evaluate(() => (window as any).store.slot)).toBe(1);
  // 다시 켜면 또 고른다. 슬롯 1 은 비어 있어 새로 시작한다
  await page.reload();
  await pick.locator('[data-slot="0"] button.primary').click();
  expect(await page.evaluate(() => (window as any).store.slot)).toBe(0);
  expect(await game(page, (g) => g.stage)).toBe(0);
});

test('작은 창에서도 판이 한 화면에 들어온다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, 'depth6');
  const b = (await page.getByTestId('board').boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(244); expect(b.y).toBeGreaterThanOrEqual(60);
  expect(b.x + b.width).toBeLessThanOrEqual(1280); expect(b.y + b.height).toBeLessThanOrEqual(670);
});

test('클릭 범위 강화: 장치를 누르면 둘레 두 겹(19칸)의 자동 장치가 함께 가속된다', async ({ page }) => {
  await open(page, 'gallery');
  expect(await game(page, (g) => [g.levels.click_boost_auto, g.levels.click_range, g.stats.click_range])).toEqual([undefined, 1, 2]);
  // 두 겹은 노드 + 첫 빛 보상 둘 다 있어야 한다: 첫 빛 보상을 받은 것처럼
  await page.evaluate(() => { (window as any).store.game.stats.click_range = 3; });
  // 자동 장치 하나를 누르면 범위 안 자동 장치가 모두 가속된다
  const { w, h, kinds } = await game(page, (g) => ({ w: g.main.size, h: g.main.h, kinds: g.main.cells.map((c: any) => c?.kind ?? null) as (string | null)[] }));
  const auto = (i: number) => ['gen_up', 'gen_down', 'gen_electron', 'assembler', 'void_out'].includes(kinds[i] ?? '');
  const inBlock = (i: number) => clickDisk(h === undefined ? hexDim((w + 1) / 2) : { w, h }, i, 2).filter(auto);
  // 범위 안 자동 장치가 가장 많은 장치를 누른다
  const gen = kinds.map((_, i) => i).filter(auto).sort((a, b) => inBlock(b).length - inBlock(a).length)[0];
  const want = inBlock(gen);
  expect(want.length).toBeGreaterThan(1);
  const p = await at(page, gen % w - 2 + 0.5, Math.floor(gen / w) - 3 + 0.5); // at 은 옛 좌표를 받는다
  await page.mouse.move(p.x, p.y);
  await page.screenshot({ path: 'test-results/click-range.png' });
  await page.mouse.down(); await page.mouse.up();
  expect(await game(page, (g) => g.rt.flatMap((r: any, i: number) => (r?.surge > 0 ? [i] : [])))).toEqual(want);
  expect(await page.evaluate(() => (window as any).store.sel)).toEqual([]); // 누른 것처럼 해도 고르지는 않는다
});

test('클릭 범위 강화: 빈 칸을 눌러도 둘레 장치가 눌린다', async ({ page }) => {
  await open(page, 'auto');
  // 공허주머니가 클릭 범위 강화 뒤라 이미 한 겹(7칸)이다
  expect(await game(page, (g) => g.stats.click_range)).toBe(2);
  // 자동 장치가 한 칸씩 띄워 놓인 판: 사이 빈 칸 (1, 1) 의 한 겹 안에 (0, 2) · (2, 2) 가 든다
  const { w, kinds } = await game(page, (g) => ({ w: g.main.size, kinds: g.main.cells.map((c: any) => c?.kind ?? null) }));
  expect(kinds[4 * w + 3]).toBeNull(); // 옛 (1, 1) = (3, 4)
  const p = await at(page, 1.5, 1.5);
  await page.mouse.move(p.x, p.y);
  await page.screenshot({ path: 'test-results/click-range-empty.png' });
  await page.mouse.down(); await page.mouse.up();
  expect(await game(page, (g) => g.rt.flatMap((r: any, i: number) => (r?.surge > 0 ? [i] : [])))).toEqual([5 * w + 2, 5 * w + 4]);
  expect(await page.evaluate(() => (window as any).store.sel)).toEqual([]);
});

test('구역 클릭 가속: 구역 안에서 누르면 그 구역 한 벌만, 구역을 3초 꾹 누르면 그 구역 전체 (들어가지 않는다)', async ({ page }) => {
  await open(page, 'zone3');
  await page.evaluate(() => { const s = (window as any).store; Object.assign(s.game.stats, { auto_click: 300, zone_surge: 1, click_range: 3 }); });
  // 구역 화면(3단, 한 변 3 육각): 맨 위 구역 6 = (1, 1) 을 3초 꾹 누른다
  const p = await at(page, 1.5, 1.5);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/zone-hold.png' });
  expect(await game(page, (g) => g.rt[6].surge)).toBe(0);
  await page.waitForTimeout(1800);
  await page.mouse.up();
  expect(await game(page, (g) => g.rt[6].surge)).toBeGreaterThan(290);
  expect(await page.evaluate(() => (window as any).store.view)).toEqual([]); // 들어가지 않았다
  await page.screenshot({ path: 'test-results/zone-whole.png' });
  // 짧게 누르면 지금처럼 들어간다
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => page.evaluate(() => (window as any).store.view)).toEqual([6]);
});

test('첫 발견 카드: 줄을 서서 하나씩, 도감에서 보기와 다시 보기', async ({ page }) => {
  await open(page, 'discovery&guide=1');
  const card = page.getByTestId('discovery');
  await expect(card).toContainText('탄소');
  await expect(card).toContainText('발견 8 / 19');
  await expect(card).toContainText('다음 발견');
  await expect(card).toContainText('이 게임의 조합: 헬륨 3');
  // 시뮬레이션은 멈추지 않는다
  const t = await game(page, (g) => g.time);
  await expect.poll(() => game(page, (g) => g.time)).toBeGreaterThan(t);
  await page.waitForTimeout(1700);
  await card.locator('.go').click();
  await expect(card).toContainText('발견 9 / 19');
  // 도감에서 보기: 도감이 열리고 그 칸을 가리킨다. 남은 카드는 그 위에 뜬다
  await page.waitForTimeout(1700);
  const name = await card.locator('h1').textContent();
  await page.keyboard.press('e');
  await expect(page.getByTestId('elements')).toBeVisible();
  await expect(page.locator('.detail h2')).toContainText(name!);
  await closeCards(page);
  await expect(card).toHaveCount(0);
  // 발견한 칸을 누르면 카드를 다시 본다 (연출 없이)
  await page.locator('[data-element=carbon]').click();
  await expect(card).toContainText('탄소');
  await expect(card).toHaveClass(/skip/);
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('elements')).toBeVisible();
});

test('끌어서 여럿을 고르고, 한꺼번에 옮기고 · 복사하고 · 철거한다 (구역이 생기기 전에도)', async ({ page }) => {
  await open(page, 'auto');
  // 자동 수소 줄 블록: 위 줄 (0 · 2 · 4, 0), 아래 줄 (0 · 2 · 4 · 6, 2)
  const block = (x: number, y: number) => [[0, 0], [2, 0], [4, 0], [0, 2], [2, 2], [4, 2], [6, 2]].map(([a, b]) => (y + b + 3) * 17 + x + a + 2); // 옛 좌표 + (2, 3)
  const kindsAt = (x: number, y: number) => game(page, `(g) => [${block(x, y).join(',')}].map((i) => g.main.cells[i]?.kind)` as any) as Promise<string[]>;
  await drag(page, [7.5, 2.5], [0.2, 0.2]);
  expect(await page.evaluate(() => (window as any).store.sel)).toEqual(block(0, 0));
  await expect(page.getByTestId('popup')).toContainText('장치 7개');
  const kinds = await kindsAt(0, 0);
  const energyRate = await game(page, (g) => g.last.fx.energy);
  // 고른 장치 하나를 끌면 모두 같은 간격으로 옮겨진다 (짝수 열만큼 옮기면 칸 배치도 같다). 선도 따라가 그대로 흐른다
  await drag(page, [2.5, 0.5], [4.5, 4.5]);
  expect(await kindsAt(2, 4)).toEqual(kinds);
  expect(await game(page, (g) => [53, 55, 57, 87, 89, 91, 93].every((i) => !g.main.cells[i]))).toBe(true);
  expect((await page.evaluate(() => (window as any).store.sel)).sort((a: number, b: number) => a - b)).toEqual(block(2, 4));
  await expect.poll(() => game(page, (g) => g.last.fx.energy)).toBeCloseTo(energyRate, 3);
  // 팝업 옮기기: 맨 앞 장치가 갈 칸을 누른다. 판 밖으로 나가면 옮기지 않는다
  await page.getByTestId('popup').getByRole('button', { name: '옮기기' }).click();
  await click(page, 12.5, 2.5);
  expect(await game(page, (g) => g.main.cells[123]?.kind)).toBe(kinds[0]);
  await click(page, 4.5, 7.5);
  expect(await kindsAt(4, 7)).toEqual(kinds);
  // 복사 · 붙여넣기도 처음부터 된다
  await page.keyboard.press('ControlOrMeta+c'); await page.keyboard.press('ControlOrMeta+v');
  await click(page, 0.5, 3.5); await page.keyboard.press('Escape');
  expect(await kindsAt(0, 3)).toEqual(kinds);
  await drag(page, [11.5, 9.5], [3.2, 6.2]);
  const energy = await game(page, (g) => g.energy);
  await page.keyboard.press('Delete');
  expect(await game(page, (g) => g.main.cells.filter(Boolean).length)).toBe(7);
  expect(await game(page, (g) => g.energy)).toBeGreaterThan(energy);
});

test('장치 한도: 팔레트에 장치 n / 한도, 다 차면 카드가 흐려지고 더 놓지 못한다', async ({ page }) => {
  await open(page, 'connect');
  const limit = page.getByTestId('limit');
  await expect(limit).toHaveText('장치 3 / 12');
  await game(page, (g) => { g.energy = 1000; });
  await page.locator('[data-kind=manual_up]').click();
  await fillDrag(page, [0.5, 0.5], [7.5, 0.5]);
  await expect(limit).toHaveText('장치 11 / 12');
  await fillDrag(page, [0.5, 1.5], [7.5, 1.5]);
  await expect(limit).toHaveText('장치 12 / 12');
  await expect(limit).toHaveClass(/maxed/);
  await expect(page.locator('.toast')).toContainText('장치 한도가 찼다');
  await expect(page.locator('[data-card=up]')).toBeDisabled();
  // 보관함은 세지 않는다
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-kind=manual_storage]')).toBeEnabled();
  await page.locator('[data-kind=manual_storage]').click(); await click(page, 6.5, 5.5);
  expect(await game(page, (g) => g.main.cells[61]?.kind)).toBe('manual_storage');
  await expect(limit).toHaveText('장치 12 / 12');
});

test('선: 포트는 평소 숨고 우클릭하면 보인다. 입력 포트에서 거꾸로 끌어도 잇고, 철거 도구 · 우클릭으로 끊는다', async ({ page }) => {
  await open(page, 'expand2');
  await page.locator('[data-kind=gen_up]').click(); await click(page, 6.5, 5.5);
  await page.locator('[data-kind=storage]').click(); await click(page, 10.5, 5.5); await page.keyboard.press('Escape');
  const linked = () => game(page, (g) => g.main.wires.filter((w: any) => w.from === 144 && w.to === 148).length);
  // 보관함 입력 포트(왼쪽 꼭짓점)에서 생성기로 끌어도 이어진다
  const g = await gridOf(page), c = viewCenter(flatDim(4), 148), d = cornerDir(3);
  const s0 = await atView(page, c.x, c.y), s1 = await atView(page, c.x + d.x * 0.36, c.y + d.y * 0.36), t = await at(page, 6.5, 5.5);
  expect(g.cells[148]?.kind).toBe('storage');
  // 마우스만 올려서는 포트가 열리지 않는다
  await page.mouse.move(s0.x, s0.y); await page.mouse.move(s1.x, s1.y, { steps: 3 }); await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 8 }); await page.mouse.up();
  expect(await linked()).toBe(0);
  await page.keyboard.press('Escape');
  await page.mouse.click(s0.x, s0.y, { button: 'right' }); await page.mouse.move(s1.x, s1.y, { steps: 3 }); await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 8 }); await page.mouse.up();
  expect(await linked()).toBe(1);
  await expect.poll(() => game(page, (g) => g.rt[148].store.up_quark ?? 0)).toBeGreaterThan(0);
  // 철거 도구로 선을 누르면 끊긴다
  await page.keyboard.press('x');
  { const q = await wireMid(page, (w) => w.from === 144); await page.mouse.click(q.x, q.y); }
  expect(await linked()).toBe(0);
  expect(await game(page, (g) => [g.main.cells[144]?.kind, g.main.cells[148]?.kind])).toEqual(['gen_up', 'storage']);
  await page.keyboard.press('Escape');
  await link(page, [6.5, 5.5], [10.5, 5.5]);
  expect(await linked()).toBe(1);
});

test('천체 목표가 막힌 까닭을 말하고 누르면 그 노드로 트리를 연다. 핵자 조립기에서 만들 것을 고른다', async ({ page }) => {
  await open(page, 'bigbang');
  // 핵자 조립기 팝업: 자동 · 양성자 · 중성자
  await menu(page, 3.5, 2.5);
  const pick = page.getByTestId('hand-pick');
  await expect(pick.locator('[data-pick=auto]')).toHaveClass(/on/);
  await pick.locator('[data-pick=proton]').click();
  expect(await game(page, (g) => g.main.cells[40].recipe)).toBe('proton');
  await expect(page.getByTestId('popup')).toContainText('양성자만 만든다');
  await page.keyboard.press('Escape');
  // 첫 빛은 수소가 든다. 아직 전자 · 수소를 안 열었다
  await game(page, (g) => { g.cel = { k: 1, got: {} }; });
  await expect(page.getByTestId('cel-wait')).toContainText('수소 필요 — ‘전자 · 수소’ 해금');
  await page.getByTestId('goal').click();
  await expect(page.getByTestId('tree')).toBeVisible();
  await expect(page.locator('[data-node=recipe_hydrogen]')).toHaveClass(/pulse/);
  await expect(page.locator('[data-node=recipe_hydrogen]')).toBeInViewport();
  await page.keyboard.press('t');
  // 열었지만 만드는 곳이 없다
  await game(page, (g) => { g.levels = { ...g.levels, recipe_hydrogen: 1 }; });
  await expect(page.getByTestId('cel-wait')).toContainText('수소를 만드는 곳이 없다 — 양성자 1 + 전자 1');
});

test('천체가 목표여도 살 수 있는 큰 해금을 알리고, 핵자 하나만 남으면 고르라고 알린다', async ({ page }) => {
  await open(page, 'bigbang');
  await expect(page.getByTestId('buy-chip')).toHaveCount(0);
  // 장치 한도(판 넓히기 · 공간 확장 1 로 가는 길)의 선행(전자 · 수소)을 열고 에너지를 넉넉히
  await game(page, (g) => { g.levels = { ...g.levels, recipe_hydrogen: 1 }; g.energy = 1000; g.cel.got.neutron = 10; });
  const chip = page.getByTestId('buy-chip');
  await expect(chip).toContainText('장치 한도 살 수 있음');
  await expect(page.getByTestId('cel-wait')).toContainText('핵자 조립기를 양성자로');
  // 핵자 조립기 출력이 보관함에도 가면 나뉜다고 알린다
  await link(page, [3.5, 2.5], [6.5, 2.5]);
  expect(await game(page, (g) => g.main.wires.some((w: any) => w.from === 40 && w.to === 34))).toBe(true);
  await expect(page.getByTestId('cel-wait')).toContainText('보관함으로도 나뉜다 — 빛나는 보관함 선을 우클릭해 끊기');
  // 빛나는 선을 우클릭해 끊으면 알림이 사라진다
  { const q = await wireMid(page, (w) => w.from === 40 && w.to === 34); await page.mouse.click(q.x, q.y, { button: 'right' }); }
  await expect(page.getByTestId('cel-wait')).not.toContainText('보관함으로도 나뉜다');
  await chip.click();
  await expect(page.locator('[data-node=device_limit]')).toHaveClass(/pulse/);
});

test('생산량 보기: P 와 버튼으로 장치마다 초당 생산량 꼬리표를 켜고 끈다. 설정에 남는다', async ({ page }) => {
  await open(page, 'auto');
  const on = () => page.evaluate(() => (window as any).store.showRates);
  expect(await on()).toBe(true);
  await page.keyboard.press('p');
  expect(await on()).toBe(false);
  await expect(page.getByTestId('rates-toggle')).not.toHaveClass(/on/);
  await page.getByTestId('rates-toggle').click();
  expect(await on()).toBe(true);
  await expect(page.getByTestId('rates-toggle')).toHaveClass(/on/);
});

test('에너지 조절 패널: 평소 플레이에서는 숨는다', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Backquote');
  await expect(page.getByTestId('energy-panel')).toHaveCount(0);
  await page.getByRole('button', { name: '설정' }).click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(page.getByTestId('energy-panel-toggle')).toHaveCount(0);
});

test('에너지 조절 패널: 시나리오에서 ` 키 · 설정으로 열고, 적어서 정하고, 더하고 곱하고, 다음 목표에 맞춘다', async ({ page }) => {
  await open(page, 'connect');
  const panel = page.getByTestId('energy-panel'), energy = () => game(page, (g) => g.energy);
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('Backquote');
  await expect(panel).toBeVisible();
  await page.getByTestId('energy-input').fill('2.5만'); await page.getByTestId('energy-input').press('Enter');
  expect(await energy()).toBe(25000);
  await panel.locator('[data-add="100"]').click();
  await panel.locator('[data-mul="10"]').click();
  expect(await energy()).toBe(251000);
  await panel.locator('[data-set="0"]').click();
  expect(await energy()).toBe(0);
  // 다음 목표(천체 조립기 20)에 모자라면 그만큼 채우는 버튼
  await page.getByTestId('energy-goal').click();
  expect(await energy()).toBe(20);
  // 못 읽는 값은 바꾸지 않는다. 입력 칸에서 ` 는 글자다
  await page.getByTestId('energy-input').fill('많이'); await page.getByTestId('energy-input').press('Enter');
  expect(await energy()).toBe(20);
  await page.getByTestId('energy-input').press('Backquote');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: '닫기' }).click();
  await expect(panel).toHaveCount(0);
  // 설정에서도 켠다
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByTestId('energy-panel-toggle').check();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
});

test('구역 안: 판은 판 전체와 같은 크기, 요약은 왼쪽 · 지도는 오른쪽. 지도를 누르면 그 구역으로 간다', async ({ page }) => {
  // 같은 1단 구역 판(한 변 9 육각)을 판 전체로 볼 때와 크기가 같다
  await open(page, 'auto');
  const whole = await page.getByTestId('board').boundingBox();
  await open(page, 'zone2');
  await click(page, 1.5, 1.5); await moved(page);
  const inside = await page.getByTestId('board').boundingBox(), bar = await page.getByTestId('zone-bar').boundingBox(), map = await page.getByTestId('zone-map').boundingBox();
  expect(Math.abs(inside!.height - whole!.height)).toBeLessThan(2);
  expect(Math.abs(inside!.width - whole!.width)).toBeLessThan(2);
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(inside!.x + 1);
  expect(map!.x).toBeGreaterThanOrEqual(inside!.x + inside!.width - 1);
  await expect(page.locator('.side-nav')).toHaveCount(0);
  expect(await view(page)).toBe('4');
  await page.locator('[data-testid=zone-map] [data-zone="3"]').click(); await moved(page);
  expect(await view(page)).toBe('3');
  await expect(page.locator('[data-testid=zone-map] g.here')).toHaveAttribute('data-zone', '3');
});
