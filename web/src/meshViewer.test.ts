import { describe, expect, it } from 'vitest';
import { advanceSpin, batchMesh, materialColor, viewerLayers } from './meshViewer';
import type { MeshValue } from './types';
const mesh: MeshValue = { kind: 'mesh', positions: [], normals: [], indices: [0,1,2,3,4,5,6,7,8],
  materialIds: [1,0,1], materials: ['#ff0000', '#00ff0080'] };
describe('multi-layer viewer', () => {
  it('preserves independent layer inputs and defaults', () => {
    const layers = viewerLayers({ mesh_2: mesh, surface: mesh, mesh_1: mesh,
      mesh_1_spin: {kind:'float', value:-3}, mesh_2_spin:{kind:'float',value:3},
      surface_opacity:{kind:'float',value:0.75} });
    expect(layers.map(l => l.key)).toEqual(['surface','mesh_1','mesh_2']);
    expect(layers.map(l => l.spin)).toEqual([0,-3,3]);
    expect(layers[0].opacity).toBe(0.75);
    expect(layers[1].mesh).toBe(mesh);
    expect(viewerLayers({mesh})[0].key).toBe('mesh');
  });
  it('advances opposite spins with wall clock time and can pause', () => {
    expect(advanceSpin(0, 30, 0.1, false)).toBeCloseTo(Math.PI/60);
    expect(advanceSpin(0, -30, 0.1, false)).toBeCloseTo(-Math.PI/60);
    expect(advanceSpin(1, 30, 0.1, true)).toBe(1);
    expect(advanceSpin(0, 0, 0.1, false)).toBe(0);
  });
  it('preserves RGB and alpha and batches triangles by correct material', () => {
    expect(materialColor('#00ff0080')).toEqual({rgb:'#00ff00',alpha:128/255});
    expect(materialColor('#ff0000')).toEqual({rgb:'#ff0000',alpha:1});
    const batch = batchMesh(mesh);
    expect([...batch.indices]).toEqual([3,4,5,0,1,2,6,7,8]);
    expect(batch.groups).toEqual([{start:0,count:3,material:0},{start:3,count:6,material:1}]);
  });
});
