import { describe, expect, it } from 'vitest';
import { catalog, catalogByType, defaultParameters, typesCompatible } from './catalog';

describe('generated node catalog', () => {
  it('contains the full catalog with stable unique keys', () => {
    expect(catalog).toHaveLength(72);
    expect(new Set(catalog.map((node) => node.type)).size).toBe(72);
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
