import { expect, test } from '@playwright/test';

test('non-threaded WASM fallback renders without cross-origin thread support', async ({ page }) => {
  await page.goto('/?single=1');
  await expect(page.getByRole('button', { name: 'SHADE / NODAL' })).toBeVisible();
  await expect(page.locator('.geometry-preview canvas')).toBeVisible();
  await expect(page.locator('.diagnostic-bar')).toHaveCount(0);
});
