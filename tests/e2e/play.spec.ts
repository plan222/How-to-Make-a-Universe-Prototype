import { expect, test, type Page } from '@playwright/test';

/* eslint-disable @typescript-eslint/no-explicit-any */
const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
});
test.afterEach(() => expect(errors).toEqual([]));

const open = async (page: Page, scenario?: string) => { await page.goto(scenario ? `/?scenario=${scenario}` : '/'); await page.getByTestId('board').waitFor(); };
/** 격자 좌표 → 화면 좌표. 칸 왼쪽 위가 정수다 */
async function at(page: Page, x: number, y: number, inner = false) {
  const b = (await page.getByTestId(inner ? 'inner-board' : 'board').boundingBox())!;
  const size = inner ? await page.evaluate(() => { const s = (window as any).store; let g = s.open.root === 'main' ? s.game.main : s.open.root.draft; for (const i of s.open.path) g = g.cells[i].design; return g.size; }) : 10;
  const m = inner ? 0.85 : 0.28, c = b.width / (size + m * 2);
  return { x: b.x + (x + m) * c, y: b.y + (y + m) * c };
}
async function click(page: Page, x: number, y: number, inner = false) { const p = await at(page, x, y, inner); await page.mouse.click(p.x, p.y); }
async function drag(page: Page, a: [number, number], b: [number, number], inner = false) {
  const p = await at(page, ...a, inner), q = await at(page, ...b, inner);
  await page.mouse.move(p.x, p.y); await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 4 }); await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
}
const settled = (page: Page) => page.waitForTimeout(350);
const game = <T,>(page: Page, f: (g: any) => T) => page.evaluate(`(${f})(window.store.game)`) as Promise<T>;

test('구간 1: 새 게임에서 쿼크를 끌어 첫 양성자를 만들고, 새로고침해도 이어진다', async ({ page }) => {
  await open(page);
  await expect(page.locator('.palette')).toHaveCount(0);
  await expect(page.locator('.tools')).toHaveCount(0);
  for (const [y, n] of [[3.85, 2], [5.85, 1]] as const) {
    await click(page, 3.85, y);
    for (let i = 0; i < n; i++) { await page.getByTestId('popup').getByRole('button', { name: '만들기' }).click(); await expect(page.getByTestId('popup')).toContainText(`대기열 ${i + 1} / 5`); }
  }
  // 5칸 대기열의 첫 자리
  const first = { x: 0.23 + 0.09, y: 0.5 - 0.09 };
  await drag(page, [3 + first.x, 3 + first.y], [5.5, 4.5]);
  await drag(page, [3 + first.x, 3 + first.y], [5.5, 4.5]);
  await drag(page, [3 + first.x, 5 + first.y], [5.5, 4.5]);
  await expect(page.locator('.palette')).toBeVisible();
  await expect(page.getByTestId('energy')).toContainText('1');
  await page.reload();
  await expect(page.locator('.palette')).toBeVisible();
  expect(await game(page, (g) => g.rt[45].queue)).toEqual(['proton']);
});

test('구간 2: 트리에서 사고, 선으로 잇고, 낱개가 선을 탄다', async ({ page }) => {
  await open(page, 'connect');
  await page.keyboard.press('c');
  await drag(page, [3.5, 3.5], [5.5, 4.5]);
  await drag(page, [3.5, 5.5], [5.5, 4.5]);
  expect(await game(page, (g) => g.main.wires.length)).toBe(2);
  await page.keyboard.press('v');
  await click(page, 3.85, 3.85);
  await page.getByTestId('popup').getByRole('button', { name: '만들기' }).click();
  await expect.poll(() => game(page, (g) => g.rt[45].slots.length), { timeout: 5000 }).toBe(1);
  await page.keyboard.press('t');
  await page.locator('[data-node=void_pouch]').click();
  await expect(page.locator('[data-node=void_pouch]')).toHaveClass(/done/);
  await page.locator('[data-node=auto_generators]').click({ button: 'right' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.goal')).toContainText('고정한 목표');
  await expect(page.locator('.goal')).toContainText('자동 생성기');
  await expect(page.locator('.void')).toBeVisible();
});

test('구간 3: 자동 수소 줄을 복제하지 않고 손으로 깐다', async ({ page }) => {
  await open(page, 'auto');
  const before = await game(page, (g) => g.last.fx.energy);
  await page.locator('[data-kind=gen_up]').click();
  await drag(page, [0.5, 5.5], [1.5, 5.5]);
  await page.locator('[data-kind=gen_down]').click(); await click(page, 0.5, 6.5);
  await page.locator('[data-kind=assembler]').click(); await click(page, 4.5, 5.5);
  await page.locator('[data-kind=void_in]').click(); await click(page, 6.5, 5.5);
  await page.keyboard.press('v'); await click(page, 4.5, 5.5);
  await page.locator('[data-recipe=proton]').click();
  await page.keyboard.press('c');
  for (const [x, y] of [[0.5, 5.5], [1.5, 5.5], [0.5, 6.5]] as const) await drag(page, [x, y], [4.5, 5.5]);
  await drag(page, [4.5, 5.5], [6.5, 5.5]);
  await expect.poll(() => game(page, (g) => g.last.fx.energy)).toBeCloseTo(before + 1, 3);
  // 이어진 선을 누르면 끊긴다
  const wires = await game(page, (g) => g.main.wires.length);
  await click(page, 5.5, 5);
  expect(await game(page, (g) => g.main.wires.length)).toBe(wires - 1);
  await page.keyboard.press('x'); await click(page, 6.5, 5.5);
  expect(await game(page, (g) => g.main.cells[56])).toBeNull();
});

test('구간 4: PRD 6.9 예시 1 을 만들어 청사진으로 저장하고, 놓고, 고치고, 교체한다', async ({ page }) => {
  await open(page, 'warp1');
  await page.evaluate(() => { const s = (window as any).store; s.game.levels = { ...s.game.levels, warp_2: 1 }; });
  const c = await at(page, 4.5, 4.5);
  await page.mouse.dblclick(c.x, c.y);
  await expect(page.getByTestId('warp')).toBeVisible();
  await settled(page);
  const start = await game(page, (g) => g.energy);
  await page.locator('[data-kind=assembler]').click(); await click(page, 1.5, 1.5, true);
  await page.locator('[data-kind=gen_up]').click(); await page.keyboard.press('r'); await click(page, 1.5, 0.5, true);
  await page.locator('[data-kind=gen_down]').click(); await page.keyboard.press('r'); await page.keyboard.press('r'); await page.keyboard.press('r'); await click(page, 0.5, 2.5, true);
  expect(start - (await game(page, (g) => g.energy))).toBe(180);
  await page.keyboard.press('v'); await click(page, 1.5, 1.5, true);
  await page.locator('[data-recipe=proton]').click();
  await page.keyboard.press('c');
  await drag(page, [0.5, 2.5], [1.5, 1.5], true);
  await drag(page, [1.5, 1.5], [3.42, 1.5], true);
  await expect(page.locator('.sum')).toContainText('0.5/초');
  await expect(page.locator('.warns')).toContainText('노는 다운쿼크 생성기 1대 (50%)');
  await page.getByRole('button', { name: '청사진에 저장' }).click();
  await expect(page.getByTestId('dialog').locator('input')).toHaveValue('양성자 생성기');
  await page.keyboard.press('Enter');
  await expect(page.locator('.bp')).toContainText('양성자 생성기');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await expect(page.getByTestId('warp')).toHaveCount(0);

  await page.locator('.bp .pick').click();
  await drag(page, [0.5, 0.5], [2.5, 0.5]);
  expect(await game(page, (g) => g.main.cells.filter((x: any) => x?.bp === 1).length)).toBe(4);
  await page.keyboard.press('Escape');
  await page.mouse.dblclick(c.x, c.y);
  await settled(page);
  await expect(page.locator('.head')).toContainText('놓인 수 4');
  await page.locator('[data-kind=gen_up]').click(); await click(page, 2.5, 0.5, true);
  await page.keyboard.press('c'); await drag(page, [2.5, 0.5], [1.5, 1.5], true);
  await expect(page.locator('.sum')).toContainText('1/초');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await expect(page.getByTestId('dialog')).toContainText('구버전 3개');
  await expect(page.getByTestId('dialog')).toContainText('150');
  await page.getByRole('button', { name: '지금 전부 교체' }).click();
  await expect(page.locator('.bp .old')).toHaveCount(0);

  // 2단계 안에 넣고 겹쳐 연다
  await page.locator('[data-tier="2"]').click(); await click(page, 8.5, 8.5);
  await page.keyboard.press('Escape');
  const e = await at(page, 8.5, 8.5);
  await page.mouse.dblclick(e.x, e.y);
  await settled(page);
  await page.locator('.bp .pick').click();
  await drag(page, [0.5, 0.5], [2.5, 0.5], true);
  await page.getByRole('button', { name: '남은 출력 → 결과' }).click();
  await expect(page.locator('.sum')).toContainText('3/초');
  await page.keyboard.press('Escape');
  const f = await at(page, 0.5, 0.5, true);
  await page.mouse.dblclick(f.x, f.y);
  await expect(page.locator('.band')).toHaveCount(1);
  await settled(page);
  await page.locator('.band').click();
  await expect(page.locator('.band')).toHaveCount(0);
});

test('공급 자원을 고르고, 영역을 복사해 붙여넣는다', async ({ page }) => {
  await open(page, 'warp2');
  await drag(page, [0.2, 0.2], [2.8, 1.8]);
  expect(await page.evaluate(() => (window as any).store.sel.length)).toBe(6);
  await page.keyboard.press('ControlOrMeta+c'); await page.keyboard.press('ControlOrMeta+v');
  await click(page, 0.5, 6.5);
  expect(await game(page, (g) => g.main.cells.filter((x: any) => x?.kind === 'warp').length)).toBe(46);
  await page.keyboard.press('Escape');
  await page.keyboard.press('x'); await drag(page, [0.2, 6.2], [2.8, 7.8]);
  expect(await game(page, (g) => g.main.cells.filter((x: any) => x?.kind === 'warp').length)).toBe(40);
  await page.locator('[data-tier="2"]').click(); await click(page, 4.5, 6.5); await page.keyboard.press('Escape');
  const p = await at(page, 4.5, 6.5);
  await page.mouse.dblclick(p.x, p.y); await settled(page);
  await click(page, -0.42, 1.5, true);
  await page.locator('[data-supply=electron]').click();
  expect(await game(page, (g) => g.main.cells[64].design.supply)).toEqual([null, null, 'electron']);
});

test('구간 5: 6단계 판에서 트리 · 원소 · 단계 해금', async ({ page }) => {
  await open(page, 'depth6');
  await page.keyboard.press('t');
  await page.locator('[data-node=warp_7]').click();
  await expect(page.locator('.stat', { hasText: '공간 왜곡' })).toContainText('7 / 10');
  await page.keyboard.press('e');
  await expect(page.locator('[data-element]')).toHaveCount(17);
  await expect(page.locator('[data-element=hydrogen]')).toHaveClass(/known/);
});

test('구간 6: 태양이 완성되고 엔딩이 나온다', async ({ page }) => {
  await open(page, 'star');
  await click(page, 8.5, 9.5);
  await page.getByRole('button', { name: '상세 보기' }).click();
  await expect(page.getByTestId('star')).toContainText('태양의 37.2%');
  await open(page, 'ending');
  await expect(page.getByTestId('ending')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '계속 보기' }).click();
  await expect(page.getByTestId('ending')).toHaveCount(0);
});

test('설정: 표기 변경과 처음부터, 망가진 저장에서도 시작된다', async ({ page }) => {
  await open(page, 'depth6');
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByText('한국어 단위').click();
  await expect(page.getByTestId('energy')).toContainText('구');
  await page.evaluate(() => localStorage.setItem('how-to-make-a-universe', '{"version":1}'));
  await open(page);
  await expect(page.locator('.toast')).toContainText('저장을 읽지 못해');
  expect(await page.evaluate(() => localStorage.getItem('how-to-make-a-universe:broken'))).toBe('{"version":1}');
  errors.splice(0); // 손상을 알리는 경고는 의도한 것이다
});

test('작은 창에서도 판이 한 화면에 들어온다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, 'depth6');
  const b = (await page.getByTestId('board').boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(244); expect(b.y).toBeGreaterThanOrEqual(60);
  expect(b.x + b.width).toBeLessThanOrEqual(1280); expect(b.y + b.height).toBeLessThanOrEqual(670);
});
