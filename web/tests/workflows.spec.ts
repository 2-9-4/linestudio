import { expect, test, type Page } from '@playwright/test';

const outputGraph = {
  schemaVersion: 1,
  graphId: 'playwright-output',
  nodes: [
    { id: 'line', type: 'generate/Line', typeVersion: 1, position: { x: 50, y: 100 },
      parameters: { x1: 40, y1: 40, x2: 500, y2: 400, stroke: '#000000', stroke_width: 2 } },
    { id: 'output', type: 'svg/SVGOutput', typeVersion: 1, position: { x: 400, y: 100 },
      parameters: { file_name: 'e2e', width: 600, height: 450, background_color: '#ffffff', background: true } },
  ],
  edges: [{ id: 'line-output', from: { node: 'line', port: 'geometry' }, to: { node: 'output', port: 'geometry' } }],
  ui: { viewport: { x: 0, y: 0, zoom: 1 }, selectedOutput: 'output', pinnedPreviews: [] },
};

async function loadGraph(page: Page, graph: unknown) {
  await page.locator('input[type="file"]').setInputFiles({
    name: 'test.shade.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)),
  });
  await expect(page.locator('.geometry-preview canvas, .mesh-preview canvas, .image-preview')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'SHADE / NODAL' })).toBeVisible();
  await expect(page.locator('.geometry-preview canvas')).toBeVisible();
});

test('save, load, edit, undo, redo, and SVG export', async ({ page }) => {
  const save = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save Flow' }).click();
  expect((await save).suggestedFilename()).toBe('flow.shade.json');

  await loadGraph(page, outputGraph);
  const angle = page.locator('.node-card').filter({ hasText: 'Line' }).locator('input[type="number"]').first();
  await angle.fill('80', { force: true });
  await angle.press('Enter');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();

  const exported = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Selected' }).click();
  expect((await exported).suggestedFilename()).toBe('e2e.svg');
});

test('E expands a node selection and the selected nodes drag together', async ({ page }) => {
  await loadGraph(page, outputGraph);
  const line = page.locator('.react-flow__node[data-id="line"]');
  const output = page.locator('.react-flow__node[data-id="output"]');

  await line.locator('.node-card').click({ position: { x: 20, y: 16 } });
  await expect(line).toHaveClass(/selected/);
  await page.keyboard.press('e');
  await expect(line.locator('.node-card')).toHaveClass(/selected/);
  await expect(output.locator('.node-card')).toHaveClass(/selected/);

  const lineBefore = await line.boundingBox();
  const outputBefore = await output.boundingBox();
  expect(lineBefore).not.toBeNull();
  expect(outputBefore).not.toBeNull();
  await page.mouse.move(lineBefore!.x + 20, lineBefore!.y + 16);
  await page.mouse.down();
  await page.mouse.move(lineBefore!.x + 50, lineBefore!.y + 16, { steps: 10 });
  await page.mouse.up();

  const lineAfter = await line.boundingBox();
  const outputAfter = await output.boundingBox();
  const lineDelta = lineAfter!.x - lineBefore!.x;
  const outputDelta = outputAfter!.x - outputBefore!.x;
  expect(lineDelta).toBeGreaterThan(20);
  expect(Math.abs(outputDelta - lineDelta)).toBeLessThan(2);
});

test('search, timeline, variation, all-output ZIP, and animation ZIP', async ({ page }) => {
  await page.keyboard.press('/');
  const search = page.getByLabel('Search nodes');
  await expect(search).toBeFocused();
  await search.fill('Perlin Noise 3D');
  await page.getByRole('button', { name: 'Perlin Noise 3D' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();

  await page.locator('label.compact-control').filter({ hasText: /^Frames/ }).locator('input').fill('2');
  await page.locator('label.compact-control').filter({ hasText: /^Variation$/ }).locator('input').fill('1');
  const all = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export All' }).click();
  expect((await all).suggestedFilename()).toBe('shade-outputs.zip');

  const animation = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Animation' }).click();
  expect((await animation).suggestedFilename()).toBe('shade-animation.zip');
});

test('loads and previews an indexed 3D workflow', async ({ page }) => {
  const graph = structuredClone(outputGraph);
  graph.graphId = 'playwright-mesh';
  graph.nodes = [
    { id: 'grid', type: 'generate/SquareGrid', typeVersion: 1, position: { x: 30, y: 80 },
      parameters: { width: 200, height: 200, cols: 2, rows: 2, stroke: '#000000', stroke_width: 1 } },
    { id: 'extrude', type: '3d/Extrude3D', typeVersion: 1, position: { x: 330, y: 80 },
      parameters: { base_height: 5, max_height: 30, color: '#80c99a' } },
    { id: 'viewer', type: '3d/Viewer3D', typeVersion: 1, position: { x: 630, y: 80 }, parameters: {} },
  ];
  graph.edges = [
    { id: 'grid-extrude', from: { node: 'grid', port: 'geometry' }, to: { node: 'extrude', port: 'geometry' } },
    { id: 'extrude-viewer', from: { node: 'extrude', port: 'mesh' }, to: { node: 'viewer', port: 'mesh' } },
  ];
  graph.ui.selectedOutput = 'viewer';
  await loadGraph(page, graph);
  await expect(page.locator('.mesh-preview canvas')).toBeVisible();
  const stl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Selected' }).click();
  expect((await stl).suggestedFilename()).toBe('viewer.stl');
});
