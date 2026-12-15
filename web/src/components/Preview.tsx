import { useEffect, useMemo, useRef, useState } from 'react';
import type { ArtifactValue, GeometryValue, ImageValue, MeshValue, RuntimeValue } from '../types';

function SvgPreview({ value }: { value: ArtifactValue }) {
  const url = useMemo(() => URL.createObjectURL(new Blob([value.text], { type: value.mimeType })), [value]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img className="svg-preview" src={url} alt={value.fileName} draggable={false} />;
}

function ImagePreview({ value }: { value: ImageValue }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    element.width = value.width;
    element.height = value.height;
    const context = element.getContext('2d');
    if (!context) return;
    context.putImageData(new ImageData(new Uint8ClampedArray(value.pixels), value.width, value.height), 0, 0);
  }, [value]);
  return <canvas ref={canvas} className="image-preview" />;
}

function GeometryPreview({ value }: { value: GeometryValue }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const wrapper = host.current;
    const element = canvas.current;
    if (!wrapper || !element) return;

    const render = () => {
      const width = Math.max(1, wrapper.clientWidth);
      const height = Math.max(1, wrapper.clientHeight);
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.round(width * pixelRatio);
      element.height = Math.round(height * pixelRatio);
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
      const context = element.getContext('2d');
      if (!context) return;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      let coordinate = 0;
      for (const command of value.commands) {
        const size = command <= 1 ? 2 : command === 2 ? 4 : command === 3 ? 6 : command === 4 ? 7 : 0;
        if (size) {
          const x = value.coordinates[coordinate + size - 2];
          const y = value.coordinates[coordinate + size - 1];
          minX = Math.min(minX, x); minY = Math.min(minY, y);
          maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
        coordinate += size;
      }
      if (!Number.isFinite(minX)) return;
      const margin = 24;
      const scale = Math.min((width - margin * 2) / Math.max(1, maxX - minX),
        (height - margin * 2) / Math.max(1, maxY - minY));
      const offsetX = (width - (maxX - minX) * scale) * 0.5 - minX * scale;
      const offsetY = (height - (maxY - minY) * scale) * 0.5 - minY * scale;
      context.setTransform(pixelRatio * scale, 0, 0, pixelRatio * scale,
        pixelRatio * offsetX, pixelRatio * offsetY);

      for (let pathIndex = 0; pathIndex + 1 < value.pathCommandOffsets.length; pathIndex += 1) {
        const commandStart = value.pathCommandOffsets[pathIndex];
        const commandEnd = value.pathCommandOffsets[pathIndex + 1];
        let coordinateIndex = value.pathCoordinateOffsets[pathIndex];
        context.beginPath();
        for (let index = commandStart; index < commandEnd; index += 1) {
          switch (value.commands[index]) {
            case 0: context.moveTo(value.coordinates[coordinateIndex], value.coordinates[coordinateIndex + 1]); coordinateIndex += 2; break;
            case 1: context.lineTo(value.coordinates[coordinateIndex], value.coordinates[coordinateIndex + 1]); coordinateIndex += 2; break;
            case 2: context.quadraticCurveTo(...value.coordinates.slice(coordinateIndex, coordinateIndex + 4) as [number, number, number, number]); coordinateIndex += 4; break;
            case 3: context.bezierCurveTo(...value.coordinates.slice(coordinateIndex, coordinateIndex + 6) as [number, number, number, number, number, number]); coordinateIndex += 6; break;
            case 4: context.lineTo(value.coordinates[coordinateIndex + 5], value.coordinates[coordinateIndex + 6]); coordinateIndex += 7; break;
            case 5: context.closePath(); break;
          }
        }
        const style = value.styles[value.pathStyleIds[pathIndex]];
        if (style?.hasFill) {
          context.globalAlpha = style.fillOpacity;
          context.fillStyle = style.fill;
          context.fill('evenodd');
        }
        if (style?.hasStroke) {
          context.globalAlpha = 1;
          context.strokeStyle = style.stroke;
          context.lineWidth = style.strokeWidth;
          context.stroke();
        }
      }
      context.globalAlpha = 1;
    };
    const observer = new ResizeObserver(render);
    observer.observe(wrapper);
    render();
    return () => observer.disconnect();
  }, [value]);
  return <div ref={host} className="geometry-preview"><canvas ref={canvas} /></div>;
}

function MeshPreview({ value }: { value: MeshValue }) {
  const host = useRef<HTMLDivElement>(null);
  const spinning = useRef(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const reset = useRef<(() => void) | undefined>(undefined);
  const savedView = useRef<{ position: number[]; target: number[] } | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!host.current) return;
    const element = host.current;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    setError('');
    void Promise.all([import('three'), import('three/addons/controls/OrbitControls.js')]).then(([THREE, { OrbitControls }]) => {
      if (disposed) return;
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#d7dbe0');
      const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100000);
      camera.up.set(0, 0, 1);
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      element.appendChild(renderer.domElement);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.autoRotateSpeed = 1;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(value.positions, 3));
      geometry.setIndex(value.indices);
      if (value.normals.length === value.positions.length)
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(value.normals, 3));
      else geometry.computeVertexNormals();
      const materials = (value.materials.length ? value.materials : ['#a7e8bd']).map(
        (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, side: THREE.DoubleSide }),
      );
      // Batch contiguous material runs, not one draw per triangle.
      const triangles = Math.floor(value.indices.length / 3);
      const materialAt = (triangle: number) => Math.max(0, Math.min(value.materialIds[triangle] ?? 0, materials.length - 1));
      let first = 0;
      while (first < triangles) {
        const material = materialAt(first);
        let last = first + 1;
        while (last < triangles && materialAt(last) === material) last++;
        geometry.addGroup(first * 3, (last - first) * 3, material);
        first = last;
      }
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, materials);
      scene.add(mesh);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x626672, 2.2));
      const sphere = geometry.boundingSphere;
      const center = sphere?.center ?? new THREE.Vector3();
      const radius = Math.max(1, sphere?.radius ?? 100);
      const fit = () => {
        const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect));
        const distance = radius / Math.sin(halfFov) * 1.12;
        camera.position.copy(center).add(new THREE.Vector3(0.12, -1, 0.18).normalize().multiplyScalar(distance));
        controls.target.copy(center);
        camera.near = Math.max(0.001, radius / 2000);
        camera.far = Math.max(100, distance * 30);
        controls.minDistance = radius * 0.05;
        controls.maxDistance = radius * 50;
        camera.updateProjectionMatrix();
        controls.update();
      };
      const resize = () => {
        const width = Math.max(1, element.clientWidth);
        const height = Math.max(1, element.clientHeight);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(element);
      resize();
      fit();
      if (savedView.current) {
        camera.position.fromArray(savedView.current.position);
        controls.target.fromArray(savedView.current.target);
        controls.update();
      }
      reset.current = fit;
      let frame = 0;
      const animate = () => {
        frame = requestAnimationFrame(animate);
        controls.autoRotate = spinning.current;
        controls.update();
        renderer.render(scene, camera);
      };
      animate();
      cleanup = () => {
        savedView.current = { position: camera.position.toArray(), target: controls.target.toArray() };
        reset.current = undefined;
        cancelAnimationFrame(frame);
        observer.disconnect();
        controls.dispose();
        geometry.dispose();
        for (const material of materials) material.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    }).catch((reason: unknown) => {
      if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [value]);
  return <div className="mesh-preview" style={{ position: 'relative' }}>
    <div ref={host} style={{ width: '100%', height: '100%' }} />
    <div style={{ position: 'absolute', top: 8, left: 8, display: 'flex', gap: 6 }}>
      <button type="button" onClick={() => reset.current?.()}>Fit view</button>
      <button type="button" aria-pressed={autoRotate} onClick={() => {
        spinning.current = !spinning.current;
        setAutoRotate(spinning.current);
      }}>{autoRotate ? 'Stop rotation' : 'Auto rotate'}</button>
    </div>
    {error && <div role="alert" style={{ position: 'absolute', bottom: 8, left: 8 }}>3D preview: {error}</div>}
  </div>;
}

export function Preview({ value, running, status, width }: {
  value?: RuntimeValue;
  running: boolean;
  status: string;
  width?: number;
}) {
  return (
    <section className="preview-panel" style={width ? { width } : undefined}>
      <header>
        <h2>Preview</h2>
        <span className={running ? 'preview-running' : ''}>{status}</span>
      </header>
      <div className="preview-stage">
        {value?.kind === 'artifact' && <SvgPreview value={value as ArtifactValue} />}
        {value?.kind === 'geometry' && <GeometryPreview value={value as GeometryValue} />}
        {value?.kind === 'image' && <ImagePreview value={value as ImageValue} />}
        {value?.kind === 'mesh' && <MeshPreview value={value as MeshValue} />}
        {!value && <div className="preview-empty">No completed preview yet</div>}
      </div>
    </section>
  );
}
