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

test('portrait SVG and PNG previews fit the available height after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 600 });
  await page.goto('/?single');
  await expect(page.locator('.svg-preview')).toBeVisible();
  await page.locator('input[type="file"][accept=".json,.shade.json"]').setInputFiles({
    name: 'face.json', mimeType: 'application/json', buffer: face,
  });
  await expect.poll(() => svgSize(page), { timeout: 30_000 }).toEqual([684, 912]);
  const expectContained = async (selector: string) => {
    await expect.poll(() => page.locator(selector).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const stage = element.closest('.preview-stage')!.getBoundingClientRect();
      return box.top >= stage.top + 11 && box.bottom <= stage.bottom - 11 &&
        box.left >= stage.left + 11 && box.right <= stage.right - 11;
    })).toBe(true);
  };
  await expectContained('.svg-preview');
  await page.getByRole('combobox', { name: 'Preview', exact: true }).selectOption('01f37b0a-23b2-4c50-87cf-c131acc55ce3');
  await expect(page.locator('.image-preview')).toBeVisible();
  await expectContained('.image-preview');
  await page.setViewportSize({ width: 1920, height: 400 });
  await expectContained('.image-preview');
});

for (const variant of ['single', 'threaded']) {
  test(`PNG uploads expose grayscale and RGB fields in ${variant} WASM`, async ({ page }) => {
    const ports = ['field', 'r', 'g', 'b'];
    const graph = {
      schemaVersion: 1, graphId: 'png-color-channels',
      nodes: [
        { id: 'png', type: 'gradient/PNG', typeVersion: 1, position: { x: 20, y: 50 },
          parameters: { png_data: '', scale: 1 } },
        ...ports.map((id, index) => ({ id, type: 'gradient/Preview', typeVersion: 1,
          position: { x: 400, y: 50 + index * 200 }, parameters: {} })),
      ],
      edges: ports.map((port) => ({ id: `png-${port}`, from: { node: 'png', port }, to: { node: port, port: 'field' } })),
      ui: { viewport: { x: 0, y: 0, zoom: 1 }, selectedOutput: 'field', pinnedPreviews: [] },
    };
    await page.goto(variant === 'single' ? '/?single' : '/');
    await expect(page.locator('.svg-preview')).toBeVisible();
    await page.locator('input[type="file"][accept=".json,.shade.json"]').setInputFiles({
      name: 'channels.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)),
    });
    const encoded = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 3;
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'rgb(80, 160, 240)';
      context.fillRect(0, 0, 2, 3);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const png = page.locator('.react-flow__node[data-id="png"]');
    await png.getByLabel('Choose PNG image', { exact: true }).setInputFiles({
      name: 'color.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64'),
    });
    await expect(png.getByText('PNG loaded', { exact: true })).toBeAttached();
    await expect(png.locator('.output-row span')).toHaveText(['grayscale', 'R', 'G', 'B']);
    const pixel = () => page.locator('.image-preview').evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      return [canvas.width, canvas.height, ...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data];
    });
    for (const [port, value] of [['field', 149], ['r', 80], ['g', 160], ['b', 240]] as const) {
      await page.getByRole('combobox', { name: 'Preview', exact: true }).selectOption(port);
      await expect(page.locator('.image-preview')).toBeVisible();
      await expect.poll(pixel).toEqual([2, 3, value, value, value, 255]);
    }
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save Flow', exact: true }).click();
    const savedPath = await (await download).path();
    await page.locator('input[type="file"][accept=".json,.shade.json"]').setInputFiles(savedPath!);
    await expect.poll(pixel).toEqual([2, 3, 240, 240, 240, 255]);
    await expect(page.locator('.node-card.error')).toHaveCount(0);
  });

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
