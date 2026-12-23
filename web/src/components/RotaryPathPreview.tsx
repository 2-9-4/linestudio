import { useEffect, useMemo, useRef } from 'react';
import type { ArtifactValue } from '../types';
import { chartPieces, type RotaryPathJob } from '../rotaryPath';

export function RotaryPathPreview({ value }: { value: ArtifactValue }) {
  const job = useMemo(() => JSON.parse(value.text) as RotaryPathJob, [value.text]);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const { s_start_mm: start, s_end_mm: end } = job.surface;
    const w = el.width, h = el.height, pad = 25;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);
    const x = (a: number) => pad + (w - 2 * pad) * a / 360;
    const y = (s: number) => pad + (h - 2 * pad) * (s - start) / (end - start);
    ctx.strokeStyle = '#94a3b8';
    ctx.strokeRect(pad, pad, w - 2 * pad, h - 2 * pad);
    ctx.fillStyle = '#334155';
    ctx.font = '13px sans-serif';
    ctx.fillText('0°', pad, 18);
    ctx.fillText('360°', w - pad - 35, 18);
    ctx.fillText('S ' + start.toFixed(1) + ' → ' + end.toFixed(1) + ' mm', pad, h - 7);
    ctx.strokeStyle = '#0f766e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const path of job.paths) {
      for (let i = 1; i < path.length; i++) {
        for (const [s0, a0, s1, a1] of chartPieces(path[i - 1], path[i])) {
          ctx.moveTo(x(a0), y(s0)); ctx.lineTo(x(a1), y(s1));
        }
      }
    }
    ctx.stroke();
  }, [job]);
  const { layers, layer_height_mm: height, bead_width_mm: width, print_speed_mm_s: speed } = job.print;
  return <div className="surface-svg-preview" style={{ width: '100%', padding: '12px' }}>
    <div style={{ marginBottom: '8px' }}><strong>Rotary toolpath — nominal design</strong></div>
    <canvas ref={canvas} width={720} height={480} style={{ width: '100%', height: 'auto' }}
      aria-label="Unwrapped rotary toolpath with seam boundaries" />
    <p>{job.paths.length} stroke paths per layer · {layers} radial layers · {(layers * height).toFixed(2)} mm nominal thickness</p>
    <p>{width} mm bead · {height} mm layer · {speed} mm/s surface speed</p>
    <p>Each layer repeats this chart. Compile with cyl-probe for calibrated motion and an independent G-code preview.</p>
  </div>;
}
