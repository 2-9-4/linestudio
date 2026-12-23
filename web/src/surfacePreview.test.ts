import { describe, expect, it } from 'vitest';
import { surfacePreviewLayout } from './surfacePreview';
const domain = { width: 377, height: 200, radiusStart: 60, radiusEnd: 50, axialLength: 200 };
describe('circumference-scaled periodic preview', () => {
  it('scales circumference with radius and keeps all three copies touching', () => {
    const layout = surfacePreviewLayout(domain, 1000, 600);
    const base = layout.x(0.5, 0) - layout.x(-0.5, 0);
    const tip = layout.x(0.5, 1) - layout.x(-0.5, 1);
    expect(tip / base).toBeCloseTo(50/60);
    expect(layout.x(-0.5, 0) - layout.x(-1.5, 0)).toBeCloseTo(base);
    expect(layout.x(1.5, 1) - layout.x(0.5, 1)).toBeCloseTo(tip);
    expect(layout.x(-1.5, 0)).toBeGreaterThanOrEqual(0);
    expect(layout.x(1.5, 0)).toBeLessThanOrEqual(1000);
  });
  it('keeps a cylinder rectangular', () => {
    const layout = surfacePreviewLayout({ ...domain, radiusEnd: 60 }, 1000, 600);
    expect(layout.x(0.5, 0)).toBe(layout.x(0.5, 1));
    expect(layout.x(-0.5, 0)).toBe(layout.x(-0.5, 1));
  });
});
