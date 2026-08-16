import type { ArtifactValue, ImageValue, MeshValue, RuntimeValue } from './types';

function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

async function imageBlob(value: ImageValue): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = value.width;
  canvas.height = value.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas2D is unavailable');
  context.putImageData(new ImageData(new Uint8ClampedArray(value.pixels), value.width, value.height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('PNG encoding failed')),
    'image/png',
  ));
}

function meshStl(value: MeshValue): Blob {
  const triangleCount = Math.floor(value.indices.length / 3);
  const buffer = new ArrayBuffer(84 + triangleCount * 50);
  const view = new DataView(buffer);
  const title = new TextEncoder().encode('Shade/Nodal mesh');
  new Uint8Array(buffer, 0, title.length).set(title);
  view.setUint32(80, triangleCount, true);
  let offset = 84;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const ids = [value.indices[triangle * 3], value.indices[triangle * 3 + 1], value.indices[triangle * 3 + 2]];
    const points = ids.map((id) => value.positions.slice(id * 3, id * 3 + 3));
    const [a, b, c] = points;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length; ny /= length; nz /= length;
    for (const number of [nx, ny, nz, ...a, ...b, ...c]) {
      view.setFloat32(offset, number, true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'application/octet-stream' });
}

async function runtimeValueFile(value: RuntimeValue, fallbackName: string): Promise<{
  name: string; bytes: Uint8Array;
} | undefined> {
  if (value.kind === 'artifact') {
    const artifact = value as ArtifactValue;
    return { name: artifact.fileName || fallbackName, bytes: new TextEncoder().encode(artifact.text) };
  }
  if (value.kind === 'image') {
    return { name: `${fallbackName}.png`, bytes: new Uint8Array(await (await imageBlob(value as ImageValue)).arrayBuffer()) };
  }
  if (value.kind === 'mesh') {
    return { name: `${fallbackName}.stl`, bytes: new Uint8Array(await meshStl(value as MeshValue).arrayBuffer()) };
  }
  return undefined;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const record = (size: number, write: (view: DataView) => void) => {
    const bytes = new Uint8Array(size);
    write(new DataView(bytes.buffer));
    return bytes;
  };
  for (const file of files) {
    const name = encoder.encode(file.name);
    const checksum = crc32(file.bytes);
    const local = record(30, (view) => {
      view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true);
      view.setUint32(14, checksum, true); view.setUint32(18, file.bytes.length, true);
      view.setUint32(22, file.bytes.length, true); view.setUint16(26, name.length, true);
    });
    parts.push(local, name, file.bytes);
    const entryOffset = offset;
    offset += local.length + name.length + file.bytes.length;
    const header = record(46, (view) => {
      view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); view.setUint16(6, 20, true);
      view.setUint32(16, checksum, true); view.setUint32(20, file.bytes.length, true);
      view.setUint32(24, file.bytes.length, true); view.setUint16(28, name.length, true);
      view.setUint32(42, entryOffset, true);
    });
    central.push(header, name);
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, (view) => {
    view.setUint32(0, 0x06054b50, true); view.setUint16(8, files.length, true);
    view.setUint16(10, files.length, true); view.setUint32(12, centralSize, true);
    view.setUint32(16, offset, true);
  });
  const output = new Uint8Array(offset + centralSize + end.length);
  let cursor = 0;
  for (const part of [...parts, ...central, end]) { output.set(part, cursor); cursor += part.length; }
  return output;
}

export async function downloadRuntimeValue(value: RuntimeValue, fallbackName: string): Promise<void> {
  const file = await runtimeValueFile(value, fallbackName);
  if (file) download(new Blob([file.bytes as BlobPart]), file.name);
}

export async function downloadRuntimeArchive(
  values: { value: RuntimeValue; name: string; path?: string }[],
  fileName = 'shade-exports.zip',
): Promise<void> {
  const files = (await Promise.all(values.map(async ({ value, name, path }) => {
    const file = await runtimeValueFile(value, name);
    return file && { ...file, name: path ? `${path}/${file.name}` : file.name };
  }))).filter((file): file is { name: string; bytes: Uint8Array } => Boolean(file));
  download(new Blob([zipStore(files) as BlobPart], { type: 'application/zip' }), fileName);
}

export function downloadGraph(json: string): void {
  download(new Blob([json], { type: 'application/json' }), 'flow.shade.json');
}
