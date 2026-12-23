import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Small independent layers rather than the expensive example: test the real
// WASM -> material -> WebGL path with actual rendered pixels.
const node = (id: string, type: string, parameters: Record<string, unknown>, x: number, y: number) =>
  ({ id, type, typeVersion: 1, parameters, position: { x, y } });
const edge = (from: string, out: string, to: string, input: string) =>
  ({ id: from + '-' + to + '-' + input, from: {node:from,port:out}, to:{node:to,port:input} });
const graph = {
  schemaVersion: 1, graphId: 'live-cone-viewer',
  nodes: [
    node('surface','3d/FrustumSurface',{radius_start:30,radius_end:25,axial_length:60,columns:32,rows:8,color:'#bcbcbc'},0,0),
    node('grid','3d/SurfaceGrid',{columns:8,rows:5,stroke_width:2,pattern:'grid'},350,0),
    node('a','3d/SurfaceStrokeMesh',{radial_offset:0,override_color:true,color:'#ff0000'},700,0),
    node('b','3d/SurfaceStrokeMesh',{radial_offset:0.5,surface_axial_offset:2,override_color:true,color:'#0000ff'},700,600),
    node('viewer','3d/Viewer3D',{surface_inset:0.6,surface_opacity:1,mesh_1_spin:0,mesh_2_spin:3},1050,0),
  ],
  edges: [
    edge('surface','mesh','grid','surface'),edge('surface','mesh','a','surface'),
    edge('surface','mesh','b','surface'),edge('grid','geometry','a','geometry'),
    edge('grid','geometry','b','geometry'),edge('surface','mesh','viewer','surface'),
    edge('a','mesh','viewer','mesh_1'),edge('b','mesh','viewer','mesh_2'),
  ],
  ui:{viewport:{x:0,y:0,zoom:0.5},selectedOutput:'viewer',pinnedPreviews:[]},
};
async function colorCounts(page: Page) {
  const bytes = await page.locator('.mesh-canvas-host canvas').screenshot();
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + encoded;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image,0,0);
    const data = ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const counts = { red: 0, green: 0, blue: 0 };
    for (let i=0;i<data.length;i+=4) {
      const r=data[i], g=data[i+1], b=data[i+2];
      if (r>220 && g<45 && b<45) counts.red++;
      if (g>220 && r<45 && b<45) counts.green++;
      if (b>220 && r<45 && g<45) counts.blue++;
    }
    return counts;
  }, bytes.toString('base64'));
}
test('independent cone layers spin and recolor without graph evaluation', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium', 'Focused WebGL pixel regression on Chromium');
  await page.goto('/?single');
  await page.locator('input[type="file"]').setInputFiles({
    name:'live-cone-viewer.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(graph)),
  });
  const canvas = page.locator('.mesh-canvas-host canvas');
  await expect(canvas).toBeVisible({timeout:45_000});
  await page.getByRole('button',{name:'Pause spin',exact:true}).click();
  await page.getByRole('button',{name:'Reset angles',exact:true}).click();
  await page.getByRole('button',{name:'Front',exact:true}).click();
  await expect.poll(async () => (await colorCounts(page)).red).toBeGreaterThan(20);
  await expect.poll(async () => (await colorCounts(page)).blue).toBeGreaterThan(20);
  const status = await page.locator('.preview-panel > header span').textContent();
  await canvas.evaluate(element => element.setAttribute('data-live-test','original'));
  await page.getByLabel('Mesh 1 color',{exact:true}).fill('#00ff00');
  await expect.poll(async () => (await colorCounts(page)).green).toBeGreaterThan(20);
  await expect.poll(async () => (await colorCounts(page)).red).toBeLessThan(5);
  await page.getByLabel('Mesh 1 spin degrees per second',{exact:true}).fill('-3');
  await page.getByLabel('Mesh 2 spin degrees per second',{exact:true}).fill('3');
  await page.getByRole('button',{name:'Resume spin',exact:true}).click();
  const before = await canvas.screenshot();
  await expect.poll(async () => (await canvas.screenshot()).equals(before), {timeout:5000}).toBe(false);
  await expect(canvas).toHaveAttribute('data-live-test','original');
  await expect(page.locator('.preview-panel > header span')).toHaveText(status ?? '');
});
