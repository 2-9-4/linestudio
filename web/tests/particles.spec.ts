import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

for (const single of [false, true]) {
  test(`eyeball walkers render colored network trails (${single ? 'single' : 'threaded'} WASM)`, async ({ page }) => {
    const runtimeRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/wasm/')) runtimeRequests.push(request.url());
    });
    await page.goto(single ? '/?single=1' : '/');
    await expect(page.locator('.svg-preview')).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles('../flows/eyeball.json');
    await expect(page.locator('.node-card')).toHaveCount(17);
    await expect.poll(() => page.locator('.svg-preview').evaluate(async (element) => {
      const svg = await fetch((element as HTMLImageElement).src).then((response) => response.text());
      return (svg.match(/stroke="#dc542f"/g) ?? []).length;
    })).toBe(160);
    await expect(page.locator('.diagnostic-bar')).toHaveCount(0);
    expect(runtimeRequests.some((url) => url.includes(`/wasm/${single ? 'single' : 'threaded'}/`))).toBe(true);
    const downloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Selected', exact: true }).click();
    const download = await downloadEvent;
    const svg = await readFile((await download.path())!, 'utf8');
    expect(svg.match(/stroke="#dc542f"/g)).toHaveLength(160);
    expect(svg).toContain('viewBox="0 0 1000 1000"');
  });
}
