import type { SurfacePreviewDomain } from './types';

/** A circumference-scaled chart, NOT an isometric development of a cone. */
export function surfacePreviewLayout(domain: SurfacePreviewDomain, width: number, height: number) {
  const maxCircumference = 2 * Math.PI * Math.max(domain.radiusStart, domain.radiusEnd);
  const slantLength = Math.hypot(domain.axialLength, domain.radiusEnd - domain.radiusStart);
  const scale = Math.max(0.000001, Math.min(
    Math.max(1, width - 24) / (3 * maxCircumference),
    Math.max(1, height - 105) / slantLength,
  ));
  const drawHeight = slantLength * scale;
  const top = Math.max(48, (height - drawHeight) / 2);
  return {
    height: drawHeight,
    scale,
    x: (turn: number, t: number) => width / 2 +
      turn * 2 * Math.PI * (domain.radiusStart + (domain.radiusEnd - domain.radiusStart) * t) * scale,
    y: (t: number) => top + t * drawHeight,
  };
}
