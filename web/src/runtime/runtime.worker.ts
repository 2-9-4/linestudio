/// <reference lib="webworker" />

import editorCatalog from '../generated/catalog.json';

interface EmscriptenModule {
  _malloc(size: number): number;
  _free(pointer: number): void;
  _shade_create(config: number): number;
  _shade_destroy(handle: number): void;
  _shade_command(handle: number, command: number): number;
  _shade_read_event(handle: number, output: number, capacity: number): number;
  _shade_event_data(handle: number): number;
  stringToNewUTF8(value: string): number;
  UTF8ToString(pointer: number): string;
}

interface WorkerRequest {
  id: number;
  command: Record<string, unknown>;
  forceSingle?: boolean;
}

let modulePromise: Promise<EmscriptenModule> | undefined;
let runtimeHandle = 0;
let commandQueue = Promise.resolve();
let forceSingle = false;

// Vite rewrites variable dynamic imports inside source modules by appending
// `?import`. It then rejects that request when the target lives in `public/`,
// which is exactly where the separately-built Emscripten artifacts belong.
// Constructing the native importer indirectly keeps the runtime external to
// Vite's transform graph in development as well as production.
const importExternalModule = Function('url', 'return import(url)') as
  (url: string) => Promise<{ default: (options: Record<string, unknown>) => Promise<EmscriptenModule> }>;

function writeUtf8(module: EmscriptenModule, value: string): number {
  return module.stringToNewUTF8(value);
}

function readEvent(module: EmscriptenModule): unknown {
  const pointer = module._shade_event_data(runtimeHandle);
  return pointer ? JSON.parse(module.UTF8ToString(pointer)) : {};
}

async function loadModule(): Promise<EmscriptenModule> {
  const threaded = !forceSingle && self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  const variant = threaded ? 'threaded' : 'single';
  const moduleUrl = `/wasm/${variant}/shade_wasm.mjs`;
  try {
    const imported = await importExternalModule(moduleUrl);
    const module = await imported.default({
      locateFile: (file: string) => `/wasm/${variant}/${file}`,
    });
    const threadCount = Math.min(8, Math.max(1, (self.navigator.hardwareConcurrency || 2) - 1));
    const config = writeUtf8(module, JSON.stringify({ threadCount }));
    runtimeHandle = module._shade_create(config);
    module._free(config);
    if (!runtimeHandle) throw new Error('C++ runtime initialization failed');
    // The editor catalog and the separately compiled WASM must describe the
    // same node types and versions. Fail before loading a graph if stale.
    const request = writeUtf8(module, JSON.stringify({ operation: 'catalog' }));
    try {
      if (!module._shade_command(runtimeHandle, request))
        throw new Error('Could not read runtime catalog');
      const event = readEvent(module) as { catalog?: unknown[] };
      const canonical = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(canonical);
        if (value !== null && typeof value === 'object')
          return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => [key, canonical(item)]));
        return value;
      };
      if (!event.catalog || JSON.stringify(canonical(event.catalog)) !== JSON.stringify(canonical(editorCatalog)))
        throw new Error(`Stale WASM catalog: runtime has ${event.catalog?.length ?? 0} nodes, editor has ${editorCatalog.length}. From the repository root, run bash scripts/rebuild_web.sh, restart Vite and reload.`);
    } catch (error) {
      module._shade_destroy(runtimeHandle);
      runtimeHandle = 0;
      throw error;
    } finally {
      module._free(request);
    }
    return module;
  } catch (error) {
    throw new Error(
      `Unable to load the ${variant} WebAssembly runtime. Run bash scripts/rebuild_web.sh from the repository root after activating Emscripten. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

async function execute(command: Record<string, unknown>): Promise<unknown> {
  const module = await (modulePromise ??= loadModule());
  const pointer = writeUtf8(module, JSON.stringify(command));
  try {
    module._shade_command(runtimeHandle, pointer);
    return readEvent(module);
  } finally {
    module._free(pointer);
  }
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  forceSingle ||= Boolean(event.data.forceSingle);
  commandQueue = commandQueue.then(async () => {
    try {
      const result = await execute(event.data.command);
      self.postMessage({ id: event.data.id, result });
    } catch (error) {
      self.postMessage({
        id: event.data.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
});

self.addEventListener('close', () => {
  void modulePromise?.then((module) => {
    if (runtimeHandle) module._shade_destroy(runtimeHandle);
  });
});

export {};
