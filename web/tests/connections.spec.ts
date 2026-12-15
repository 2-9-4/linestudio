import { expect, test, type Locator, type Page } from '@playwright/test';

async function dragConnection(page: Page, source: Locator, target: Locator) {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  expect(from).not.toBeNull();
  expect(to).not.toBeNull();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 15 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.node-card').first()).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
});

test('edges are curved, selectable, and deletable', async ({ page }) => {
  const edge = page.locator('.react-flow__edge').first();
  expect(await edge.locator('.react-flow__edge-path').getAttribute('d')).toContain('C');
  await edge.locator('.react-flow__edge-interaction').click({ force: true });
  await expect(edge).toHaveClass(/selected/);
  await page.keyboard.press('Delete');
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
});

test('a new wire replaces the wire already connected to an input', async ({ page }) => {
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  const added = await page.locator('.react-flow__node').last().getAttribute('data-id');
  expect(added).not.toBeNull();

  const source = page.locator(
    `.react-flow__node[data-id="${added}"] .react-flow__handle.source[data-handleid="geometry"]`,
  );
  const target = page.locator(
    '.react-flow__node[data-id="rotate"] .react-flow__handle.target[data-handleid="geometry"]',
  );
  await dragConnection(page, source, target);

  await expect(page.locator('.react-flow__edge[data-id="line-rotate"]')).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await expect(page.locator(`.react-flow__edge[aria-label^="Edge from ${added} to rotate"]`)).toHaveCount(1);
});

test('dragging an existing endpoint onto empty canvas disconnects it', async ({ page }) => {
  const edge = page.locator('.react-flow__edge[data-id="line-rotate"]');
  await edge.locator('.react-flow__edge-interaction').click({ force: true });
  await expect(edge).toHaveClass(/selected/);
  const updater = edge.locator('.react-flow__edgeupdater-target');
  const from = await updater.boundingBox();
  const panel = await page.locator('.graph-panel').boundingBox();
  expect(from).not.toBeNull();
  expect(panel).not.toBeNull();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(panel!.x + panel!.width / 2, panel!.y + 80, { steps: 15 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
});
