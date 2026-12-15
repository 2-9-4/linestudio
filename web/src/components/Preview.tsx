import { useEffect, useMemo, useRef, useState } from 'react';
import type { ArtifactValue, GeometryValue, ImageValue, MeshValue, RuntimeValue, SurfacePreviewDomain } from '../types';
import { surfacePreviewLayout } from '../surfacePreview';

function TaperedPreview({ url, domain }: { url: string; domain: SurfacePreviewDomain }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const wrapper = host.current, element = canvas.current;
    if (!wrapper || !element) return;
    let disposed = false;
    const image = new Image();
    const raster = document.createElement('canvas');
    setLoaded(false);
    const render = () => {
      if (disposed || !raster.width || !image.complete || !image.naturalWidth) return;
      const w = Math.max(1, wrapper.clientWidth), h = Math.max(1, wrapper.clientHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.round(w * dpr);
      element.height = Math.round(h * dpr);
      element.style.width = `${w}px`;
      element.style.height = `${h}px`;
      const ctx = element.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const l = surfacePreviewLayout(domain, w, h);
      // Draw a repeated strip at the local physical circumference.
      // The common horizontal scale and slant-height scale are identical.
      ctx.fillStyle = '#f1efe9';
      ctx.strokeStyle = '#64748b';
      for (let tile = -1; tile <= 1; tile++) {
        const left = tile - 0.5, right = tile + 0.5;
        ctx.beginPath();
        ctx.moveTo(l.x(left, 0), l.y(0));
        ctx.lineTo(l.x(right, 0), l.y(0));
        ctx.lineTo(l.x(right, 1), l.y(1));
        ctx.lineTo(l.x(left, 1), l.y(1));
        ctx.closePath();
        ctx.globalAlpha = tile === 0 ? 1 : 0.5;
        ctx.fill();
        ctx.save();
        ctx.clip();
        // One raster strip per device-pixel row; using a shared image avoids
        // reparsing thousands of SVG paths separately for each repeat.
        const strips = Math.max(1, Math.ceil(l.height * dpr));
        for (let row = 0; row < strips; row++) {
          const t = row / strips, next = (row + 1) / strips;
          const middle = (t + next) / 2;
          const x0 = l.x(left, middle), x1 = l.x(right, middle);
          ctx.drawImage(raster, 0, t * raster.height, raster.width,
            raster.height / strips, x0, l.y(t), x1 - x0, l.height / strips + 0.35 / dpr);
        }
        ctx.restore();
        ctx.globalAlpha = 1;
        ctx.stroke();
      }
      // Mark the two copies of the same seam, not the outside repeat edges.
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#f59e0b';
      ctx.setLineDash([6, 4]);
      for (const u of [-0.5, 0.5]) {
        ctx.beginPath();
        ctx.moveTo(l.x(u, 0), l.y(0));
        ctx.lineTo(l.x(u, 1), l.y(1));
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e4e8ef';
      for (const [u, label] of [[-1, 'Previous turn'], [0, 'One revolution'], [1, 'Next turn']] as const)
        ctx.fillText(label, l.x(u, 0), l.y(0) - 23);
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('0° seam', l.x(-0.5, 0), l.y(0) - 7);
      ctx.fillText('360° seam', l.x(0.5, 0), l.y(0) - 7);
      ctx.fillStyle = '#e4e8ef';
      ctx.fillText(`Start Ø ${(2 * domain.radiusStart).toFixed(2)} mm · C ${(2 * Math.PI * domain.radiusStart).toFixed(2)} mm`,
        l.x(0, 0), l.y(0) - 40);
      ctx.fillText(`End Ø ${(2 * domain.radiusEnd).toFixed(2)} mm · C ${(2 * Math.PI * domain.radiusEnd).toFixed(2)} mm`,
        l.x(0, 1), l.y(1) + 20);
      ctx.fillStyle = '#a7b0bf';
      ctx.fillText('Circumference-scaled view · seam edges are the same angle', w / 2, l.y(1) + 37);
    };
    image.onload = () => {
      if (disposed) return;
      const scale = Math.min(4096 / Math.max(domain.width, domain.height),
        Math.max(2, 2048 / domain.width));
      raster.width = Math.max(1, Math.round(domain.width * scale));
      raster.height = Math.max(1, Math.round(domain.height * scale));
      raster.getContext('2d')?.drawImage(image, 0, 0, raster.width, raster.height);
      setLoaded(true);
      render();
    };
    const observer = new ResizeObserver(render);
    observer.observe(wrapper);
    image.src = url;
    return () => {
      disposed = true;
      image.onload = null;
      observer.disconnect();
    };
  }, [url, domain]);
  return <div className="tapered-preview" ref={host}>
    <canvas ref={canvas} aria-label="Tapered periodic surface preview with marked seams" />
    {!loaded && <div className="surface-loading">Rendering surface preview…</div>}
  </div>;
}

function SvgPreview({ value }: { value: ArtifactValue }) {
  const url = useMemo(() => URL.createObjectURL(new Blob([value.text], { type: value.mimeType })), [value]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [showSeams, setShowSeams] = useState(false);
  if (!value.surface) return <img className="svg-preview" src={url} alt={value.fileName} draggable={false} />;
  return <div className="surface-svg-preview">
    <div className="surface-preview-controls">
      <button type="button" aria-pressed={!showSeams} onClick={() => setShowSeams(false)}>Rotary chart</button>
      <button type="button" aria-pressed={showSeams} onClick={() => setShowSeams(true)}>Taper &amp; repeats</button>
    </div>
    {showSeams ? <TaperedPreview url={url} domain={value.surface} /> :
      <img className="svg-preview surface-chart" src={url} alt={value.fileName} draggable={false} />}
  </div>;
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
  const view = useRef<((direction: 'front' | 'side' | 'top' | 'iso' | 'near' | 'far') => void) | undefined>(undefined);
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
      renderer.domElement.tabIndex = 0;
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D surface view. Drag to orbit, right drag to pan, scroll to zoom.');
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'none';
      controls.enableRotate = true;
      controls.enableZoom = true;
      controls.enablePan = true;
      controls.enableDamping = true;
      controls.listenToKeyEvents(renderer.domElement);
      const stopSpin = () => {
        spinning.current = false;
        setAutoRotate(false);
      };
      controls.addEventListener('start', stopSpin);
      const focusCanvas = () => renderer.domElement.focus({ preventScroll: true });
      renderer.domElement.addEventListener('pointerdown', focusCanvas);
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
      reset.current = () => { stopSpin(); fit(); };
      view.current = (direction) => {
        stopSpin();
        const distance = camera.position.distanceTo(controls.target);
        if (direction === 'near' || direction === 'far') {
          const offset = camera.position.clone().sub(controls.target);
          const next = THREE.MathUtils.clamp(distance * (direction === 'near' ? 0.8 : 1.25),
            controls.minDistance, controls.maxDistance);
          camera.position.copy(controls.target).add(offset.normalize().multiplyScalar(next));
        } else {
          const dir = direction === 'front' ? new THREE.Vector3(0, -1, 0) :
            direction === 'side' ? new THREE.Vector3(1, 0, 0) :
            direction === 'top' ? new THREE.Vector3(0, -0.00001, 1) :
            new THREE.Vector3(1, -1, 0.65);
          controls.target.copy(center);
          camera.position.copy(center).add(dir.normalize().multiplyScalar(distance));
        }
        controls.update();
      };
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
        view.current = undefined;
        controls.removeEventListener('start', stopSpin);
        renderer.domElement.removeEventListener('pointerdown', focusCanvas);
        controls.stopListenToKeyEvents();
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
    <div ref={host} className="mesh-canvas-host" />
    <div className="mesh-view-controls">
      <button type="button" onClick={() => reset.current?.()}>Fit view</button>
      <button type="button" onClick={() => view.current?.('front')}>Front</button>
      <button type="button" onClick={() => view.current?.('side')}>Side</button>
      <button type="button" onClick={() => view.current?.('top')}>Top</button>
      <button type="button" onClick={() => view.current?.('iso')}>3/4 view</button>
      <button type="button" aria-label="Zoom in" onClick={() => view.current?.('near')}>+</button>
      <button type="button" aria-label="Zoom out" onClick={() => view.current?.('far')}>−</button>
      <button type="button" aria-pressed={autoRotate} onClick={() => {
        spinning.current = !spinning.current;
        setAutoRotate(spinning.current);
      }}>{autoRotate ? 'Stop rotation' : 'Auto rotate'}</button>
    </div>
    <div className="mesh-view-help">Drag: orbit · Right-drag: pan · Scroll: zoom</div>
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
