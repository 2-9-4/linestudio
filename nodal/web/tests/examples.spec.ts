import { expect, test } from '@playwright/test';

test('loads a bundled graph into a visible viewport and adds nodes on-screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.geometry-preview canvas')).toBeVisible();
  await expect(page.locator('.node-card').first()).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles('../flows/default.shade.json');
  await expect(page.locator('.geometry-preview canvas')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.node-card')).toHaveCount(29);
  await expect(page.locator('.node-card').first()).toBeVisible();
  expect(await page.locator('.node-card').first().evaluate((node) =>
    getComputedStyle(node).visibility)).toBe('visible');

  const panel = await page.locator('.graph-panel').boundingBox();
  expect(panel).not.toBeNull();
  const visibleNodes = await page.locator('.node-card').evaluateAll((elements, bounds) =>
    elements.filter((element) => {
      const node = element.getBoundingClientRect();
      return node.right > bounds!.x && node.left < bounds!.x + bounds!.width &&
        node.bottom > bounds!.y && node.top < bounds!.y + bounds!.height;
    }).length, panel);
  expect(visibleNodes).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await expect(page.locator('.node-card')).toHaveCount(30);
  await expect(page.locator('.node-card').last()).toBeVisible();
  const added = await page.locator('.node-card').last().boundingBox();
  expect(added).not.toBeNull();
  expect(added!.x + added!.width).toBeGreaterThan(panel!.x);
  expect(added!.x).toBeLessThan(panel!.x + panel!.width);
  expect(added!.y + added!.height).toBeGreaterThan(panel!.y);
  expect(added!.y).toBeLessThan(panel!.y + panel!.height);
});
