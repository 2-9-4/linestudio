import { describe, expect, it } from 'vitest';
import { catalog, catalogByType, defaultParameters, typesCompatible } from './catalog';

describe('generated node catalog', () => {
  it('contains the full catalog with stable unique keys', () => {
    expect(catalog).toHaveLength(93);
    expect(new Set(catalog.map((node) => node.type)).size).toBe(93);
    expect(catalog.every((node) => node.category.length > 0)).toBe(true);
  });

  it('enforces meaningful value types', () => {
    expect(typesCompatible('Geometry2D', 'Geometry2D')).toBe(true);
    expect(typesCompatible('Geometry2D', 'ScalarField2D')).toBe(false);
    expect(typesCompatible('Int32', 'Float64')).toBe(true);
    expect(typesCompatible('AttributeArray', 'FieldOrAttribute')).toBe(true);
  });

  it('derives parameter defaults from the C++ catalog', () => {
    expect(defaultParameters('deform/Rotate')).toMatchObject({ angle: 0, cx: 450, cy: 350 });
    expect(catalogByType.get('svg/SVGOutput')?.sink).toBe(true);
    expect(catalogByType.get('svg/SVGOutput')?.inputs).toContainEqual({
      key: 'surface', label: 'surface', type: 'Mesh3D', optional: true,
    });
    expect(defaultParameters('3d/FrustumSurface')).toMatchObject({ base_radius: 60, taper_degrees: 2, axial_length: 200, grid_pattern: 'grid' });
    expect(defaultParameters('3d/FrustumSurface')).not.toHaveProperty('radius_end');
    expect(catalogByType.get('3d/FrustumSurface')?.version).toBe(2);
    expect(defaultParameters('gradient/Math')).toMatchObject({ operation: 'add', value_a: 0, value: 1, value_c: 0, clamp_output: false });
    const math = catalogByType.get('gradient/Math');
    expect(math?.version).toBe(2);
    expect(math?.parameters[0].choices).toEqual(expect.arrayContaining(['multiply', 'divide', 'power', 'sin', 'lerp', 'compare', 'wrap', 'scale', 'add scalar']));
    expect(math?.inputs.filter((port) => port.type === 'ScalarField2D').map((port) => port.key)).toEqual(['a', 'b', 'c']);
    expect(defaultParameters('3d/SurfaceGrid')).toMatchObject({ pattern: 'surface' });
    expect(defaultParameters('3d/Viewer3D')).toMatchObject({ surface_inset: 0, mesh_1_spin: 0, mesh_2_opacity: 1 });
    expect(defaultParameters('3d/SurfaceStrokeMesh')).toMatchObject({ surface_axial_offset: 0 });
    expect(defaultParameters('output/RotaryToolpath')).toMatchObject({ layers: 2, s_start: 15, layer_height: .2, bead_width: .44 });
  });

  it('provides defaults for unconnected float inputs, including 3D Perlin time', () => {
    for (const node of catalog) {
      for (const input of node.inputs.filter((port) => port.type === 'Float64')) {
        expect(node.parameters.find((parameter) => parameter.key === input.key)?.kind,
          `${node.type}.${input.key}`).toBe('float');
      }
    }
    expect(defaultParameters('gradient/PerlinNoise3D')).toMatchObject({ time: 0 });
  });
});
