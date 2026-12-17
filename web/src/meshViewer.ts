import type { MeshValue, RuntimeValue } from './types';

export interface ViewerLayer {
  key: string;
  label: string;
  mesh: MeshValue;
  spin: number;
  opacity: number;
}

export const viewerLayerKeys = ['surface', 'mesh', 'mesh_1', 'mesh_2', 'mesh_3', 'mesh_4'] as const;
export function viewerLayers(values?: Record<string, RuntimeValue>): ViewerLayer[] {
  if (!values) return [];
  const numeric = (key: string, fallback: number) => {
    const v = values[key] as { kind: string; value?: unknown } | undefined;
    return v?.kind === 'float' && typeof v.value === 'number' && Number.isFinite(v.value) ? v.value : fallback;
  };
  return viewerLayerKeys.flatMap((key) => {
    const value = values[key];
    if (value?.kind !== 'mesh') return [];
    return [{
      key, label: key === 'surface' ? 'Substrate' : key === 'mesh' ? 'Mesh' : 'Mesh ' + key.slice(5),
      mesh: value as MeshValue, spin: key === 'surface' ? 0 : numeric(key + '_spin', 0),
      opacity: Math.max(0, Math.min(1, numeric(key + '_opacity', 1))),
    }];
  });
}

// Three.Color accepts RGB hex but not CSS #RRGGBBAA. Parse alpha separately.
export function materialColor(hex: string): { rgb: string; alpha: number } {
  if (/^#[0-9a-f]{8}$/i.test(hex))
    return { rgb: hex.slice(0, 7), alpha: parseInt(hex.slice(7), 16) / 255 };
  if (/^#[0-9a-f]{6}$/i.test(hex)) return { rgb: hex, alpha: 1 };
  return { rgb: '#a7e8bd', alpha: 1 };
}

export function advanceSpin(angle: number, rate: number, elapsedSeconds: number, paused: boolean): number {
  return paused ? angle : (angle + rate * Math.PI / 180 * Math.max(0, Math.min(elapsedSeconds, 0.1))) % (2 * Math.PI);
}

// Batch faces by material, preserving index order within each material.
// This also handles interleaved material IDs without thousands of draw calls.
export function batchMesh(mesh: MeshValue) {
  const buckets: number[][] = Array.from({ length: Math.max(1, mesh.materials.length) }, () => []);
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const id = mesh.materialIds[i / 3] ?? 0;
    const bucket = buckets[Number.isInteger(id) && id >= 0 && id < buckets.length ? id : 0];
    bucket.push(mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]);
  }
  const indices = new Uint32Array(buckets.reduce((n, bucket) => n + bucket.length, 0));
  const groups: { start: number; count: number; material: number }[] = [];
  let start = 0;
  buckets.forEach((bucket, material) => {
    if (bucket.length) {
      indices.set(bucket, start);
      groups.push({ start, count: bucket.length, material });
      start += bucket.length;
    }
  });
  return { indices, groups };
}
