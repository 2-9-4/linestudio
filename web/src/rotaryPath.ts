// Wire contract shared with cyl-probe. Angles are never reduced in the data.
export interface RotaryPathJob {
  schema: 'cylpath-v1';
  surface: {
    s_start_mm: number; s_end_mm: number;
    radius_start_mm: number; radius_end_mm: number;
  };
  print: { layers: number; layer_height_mm: number; bead_width_mm: number; print_speed_mm_s: number };
  paths: [number, number][][];
}

/** Split only for the chart display; do not mutate winding in the job. */
export function chartPieces(p: [number, number], q: [number, number]): [number, number, number, number][] {
  const [s0, a0] = p, [s1, a1] = q;
  const cuts = [0, 1];
  if (a0 !== a1) {
    for (let k = Math.floor(Math.min(a0, a1) / 360) + 1; k * 360 < Math.max(a0, a1); k++) {
      cuts.push((k * 360 - a0) / (a1 - a0));
    }
  }
  cuts.sort((a, b) => a - b);
  const s = (t: number) => s0 + t * (s1 - s0);
  const a = (t: number) => a0 + t * (a1 - a0);
  return cuts.slice(1).map((end, i) => {
    const begin = cuts[i], tile = Math.floor(a((begin + end) / 2) / 360) * 360;
    return [s(begin), a(begin) - tile, s(end), a(end) - tile];
  });
}
