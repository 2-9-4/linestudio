import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('exports a radial multilayer job from native geometry and displays its chart', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type="file"]').setInputFiles('../examples/conical-print.json');
  await expect(page.getByText('Rotary toolpath — nominal design')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/3 radial layers/)).toBeVisible();
  await expect(page.getByLabel('Unwrapped rotary toolpath with seam boundaries')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Selected', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('grid-a.cylpath.json');
  const path = await file.path();
  if (!path) throw new Error('missing exported file');
  const job = JSON.parse(await readFile(path, 'utf8'));
  expect(job.schema).toBe('cylpath-v1');
  expect(job.print.layers).toBe(3);
  expect(job.surface.s_start_mm).toBe(15);
  expect(job.paths.length).toBeGreaterThan(10);
  expect(job.paths.every((p: number[][]) => p.every(([s]) => s >= 15 && s <= 215))).toBe(true);
});
