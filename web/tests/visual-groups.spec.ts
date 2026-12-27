import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const graph = {
  schemaVersion: 1, graphId: 'visual-group-regression',
  nodes: [
    { id: 'line', type: 'generate/Line', typeVersion: 1, position: { x: 0, y: 0 }, parameters: {} },
    { id: 'rotate', type: 'deform/Rotate', typeVersion: 1, position: { x: 340, y: 0 }, parameters: {} },
    { id: 'output', type: 'svg/SVGOutput', typeVersion: 1, position: { x: 720, y: 0 }, parameters: {} },
  ],
  edges: [
    { id: 'line-rotate', from: { node: 'line', port: 'geometry' }, to: { node: 'rotate', port: 'geometry' } },
    { id: 'rotate-output', from: { node: 'rotate', port: 'geometry' }, to: { node: 'output', port: 'geometry' } },
  ],
  ui: { viewport: { x: 0, y: 0, zoom: 1 }, selectedOutput: 'output', pinnedPreviews: [] },
};
test('labels and collapsed visual groups are editable, movable and persist without changing the DAG', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'visual-group.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)),
  });
  const line = page.getByTestId('rf__node-line');
  const rotate = page.getByTestId('rf__node-rotate');
  await expect(line).toBeVisible();
  await line.getByRole('button', { name: 'Edit annotation for Line' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Label').fill('Base pattern');
  await dialog.getByLabel('Comment').fill('Geometry before rotation.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(line.getByText('Base pattern')).toBeVisible();
  await expect(line.getByText('Geometry before rotation.')).toBeVisible();
  await line.locator('.node-card-header').click({ position: { x: 45, y: 10 } });
  await rotate.locator('.node-card-header').click({ modifiers: ['Control'], position: { x: 45, y: 10 } });
  await page.getByRole('button', { name: 'Group Selection', exact: true }).click();
  await dialog.getByLabel('Label').fill('Pattern stage');
  await dialog.getByLabel('Comment').fill('Prepare the lines.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Fit Graph' }).click();
  const group = page.locator('.visual-group-card');
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: 'Collapse Pattern stage' }).click();
  await expect(line).toBeHidden();
  await expect(rotate).toBeHidden();
  await expect(group.getByText('Rotate · geometry')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  const header = group.locator('.visual-group-header');
  const bounds = await header.boundingBox();
  if (!bounds) throw new Error('missing collapsed group header');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 12);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 60, bounds.y + 52, { steps: 8 });
  await page.mouse.up();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save Flow' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error('missing saved flow');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  expect(saved.edges).toEqual(graph.edges);
  expect(saved.visualGroups[0]).toMatchObject({ label: 'Pattern stage', comment: 'Prepare the lines.',
    nodeIds: ['line', 'rotate'], collapsed: true });
  expect(saved.nodes[0]).toMatchObject({ label: 'Base pattern', comment: 'Geometry before rotation.' });
  expect(saved.nodes[0].position.x).toBeGreaterThan(10);
  expect(saved.nodes[1].position.x - saved.nodes[0].position.x).toBeCloseTo(340);
  expect(saved.nodes[2].position).toEqual(graph.nodes[2].position);

  await page.locator('input[type=file]').setInputFiles({
    name: 'saved.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(group.getByRole('button', { name: 'Expand Pattern stage' })).toBeVisible();
  await group.getByRole('button', { name: 'Expand Pattern stage' }).click();
  await expect(line).toBeVisible();
  await expect(rotate).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await group.getByRole('button', { name: 'Ungroup', exact: true }).click();
  await expect(group).toHaveCount(0);
  await expect(line).toBeVisible();
});
