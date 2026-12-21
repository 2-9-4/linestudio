import { describe, expect, it } from 'vitest';
import { chartPieces } from './rotaryPath';
describe('rotary chart preview', () => {
  it('splits a seam crossing without a backwards revolution', () => {
    expect(chartPieces([10, 359], [12, 361])).toEqual([[10,359,11,360],[11,0,12,1]]);
    expect(chartPieces([12, 361], [10, 359])).toEqual([[12,1,11,0],[11,360,10,359]]);
  });
  it('keeps a full ring and repeated turns visible', () => {
    expect(chartPieces([10, 0], [10, 360])).toEqual([[10,0,10,360]]);
    expect(chartPieces([10, -360], [10, 720])).toHaveLength(3);
  });
});
