import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

const face = readFileSync(new URL('../../flows/face.json', import.meta.url));
test.use({ viewport: { width: 1920, height: 1080 } });

async function overrideSize(page: Page, card: Locator, checked: boolean) {
  await page.getByRole('button', { name: 'Fit Graph', exact: true }).click();
  const checkbox = card.getByRole('checkbox', { name: 'override size', exact: true });
  await expect(checkbox).toBeInViewport();
  await checkbox.setChecked(checked);
}

async function svgSize(page: Page) {
  return page.locator('.svg-preview').evaluate(async (element) => {
    const text = await (await fetch((element as HTMLImageElement).src)).text();
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    return [Number(svg.getAttribute('width')), Number(svg.getAttribute('height'))];
  });
}

for (const variant of ['single', 'threaded']) {
  test(`face image size inherits and explicitly overrides in ${variant} WASM`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(variant === 'single' ? '/?single' : '/');
    await expect(page.locator('.svg-preview')).toBeVisible();
    await page.locator('input[type="file"][accept=".json,.shade.json"]').setInputFiles({
      name: 'face.json', mimeType: 'application/json', buffer: face,
    });
    await expect.poll(() => svgSize(page), { timeout: 30_000 }).toEqual([684, 912]);

    const packing = page.locator('.react-flow__node[data-id="n15"]');
    const output = page.locator('.react-flow__node[data-id="n5"]');
    const preview = page.locator('.react-flow__node[data-id="01f37b0a-23b2-4c50-87cf-c131acc55ce3"]');
    for (const card of [packing, output, preview]) {
      await expect(card.getByText('Size from input', { exact: true })).toBeAttached();
      await expect(card.getByRole('spinbutton', { name: 'width', exact: true })).toHaveCount(0);
      await expect(card.getByRole('spinbutton', { name: 'height', exact: true })).toHaveCount(0);
    }

    const png = page.locator('.react-flow__node[data-id="ed66b48f-74ee-4cfc-888c-a872e6fb8941"]');
    await png.getByRole('spinbutton', { name: 'scale', exact: true }).fill('1', { force: true });
    await expect.poll(() => svgSize(page), { timeout: 30_000 }).toEqual([384, 512]);

    await overrideSize(page, packing, true);
    await expect(packing.getByRole('spinbutton', { name: 'width', exact: true })).toHaveValue('684');
    await expect.poll(() => svgSize(page), { timeout: 30_000 }).toEqual([684, 912]);
    await overrideSize(page, packing, false);
    await expect.poll(() => svgSize(page), { timeout: 30_000 }).toEqual([384, 512]);

    await overrideSize(page, output, true);
    await expect(output.getByRole('spinbutton', { name: 'height', exact: true })).toHaveValue('912');
    await expect.poll(() => svgSize(page)).toEqual([684, 912]);
    await overrideSize(page, output, false);
    await expect.poll(() => svgSize(page)).toEqual([384, 512]);
    await expect(page.locator('.node-card.error')).toHaveCount(0);
  });
}
