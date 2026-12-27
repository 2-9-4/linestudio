# Shade / Nodal

Shade/Nodal is a typed procedural-geometry editor with a C++20 computation core. The editor is React/React Flow, computation runs in a dedicated Web Worker, and the same core builds as a native CLI and as single-threaded or pthread-enabled WebAssembly.

The legacy LiteGraph sources remain in `js/` only as a visual/behavior reference. The supported application is in `web/`; the supported graph files are the versioned documents in `flows/`.

## Build and test

Requirements are CMake 3.20+, Ninja, a C++20 compiler, Node 20+, and npm. The first native configure downloads pinned Clipper2, Earcut, and Manifold sources.

```bash
cmake --preset native-release
cmake --build --preset native-release
ctest --test-dir build/native-release --output-on-failure
build/native-release/shade_benchmark
build/native-release/shade_benchmark flows/videos-double-tri.shade.json n5 50

cd web
npm ci
npm test
npm run build
```

The browser runtime requires Emscripten 6.0.5. After activating that SDK:

```bash
source "/mnt/files/sdks/emsdk/emsdk_env.sh"
./scripts/build_wasm.sh
cd web
npm run dev
```

Open the Vite URL, not a `file://` URL. The development and preview servers set COOP/COEP headers. The editor selects `web/public/wasm/threaded` when cross-origin isolation and `SharedArrayBuffer` are available, otherwise it loads `web/public/wasm/single`. Add `?single=1` to force and test the fallback.

## Native automation

```bash
build/native-release/shade validate flows/default.shade.json
build/native-release/shade render flows/default.shade.json --out renders --output all --jobs 8
build/native-release/shade render flows/default.shade.json --out renders \
  --frames 0:119 --fps 30 --variations 0:3 --archive animation.zip --jobs 8
```

`--frame`, `--frame-count`, `--duration`, `--variation`, and `--variation-count` are also available for individual renders. Frame and variation ranges are inclusive. Batch output is namespaced by frame/variation and can be written directly or collected in a store-mode ZIP.

## Runtime behavior

- Values passed between nodes are immutable typed C++ values, including packed `Geometry2D`, field bytecode, attributes, predicates, indexed meshes, raster images, and artifacts.
- The runtime reverse-traces active sinks, intersects that set with descendants of dirty nodes, and reuses all other cache entries.
- Ready nodes run concurrently on one priority scheduler. Historical node cost plus longest remaining sink route determines priority at merges.
- Results commit atomically only for the current revision. Algorithms poll the cancellation epoch, active previews remain pinned in the LRU, and memory pressure is reported as a diagnostic.
- Live SVG outputs return packed render packets to Canvas2D. SVG text, PNG bytes, STL bytes, and ZIP archives are created only by export operations.
- Structural edits use `applyEdits`; unchanged upstream results survive rewiring, undo/redo, and sink changes.

The graph schema and compatibility rules are documented in [docs/graph-schema.md](docs/graph-schema.md). Porting decisions and intentional fixes are in [docs/porting-notes.md](docs/porting-notes.md). The [Gradient Math operation reference](docs/gradient-math.md) documents its field/scalar operands and mathematical behavior.

## Layout

- `core/`: portable values, catalog, validation, node implementations, scheduler, serializers
- `cli/`: `shade` validation and batch renderer
- `web/`: strict TypeScript React Flow editor and runtime worker
- `flows/`: all bundled examples ported to schema version 1
- `tests/`: native correctness, determinism, cancellation, invalidation, parallelism, and export tests
- `web/tests/`: Playwright workflow coverage for threaded and fallback WASM
- `scripts/`: catalog generation, one-time bundled-flow porting, and dual-WASM builds

No general LiteGraph JSON importer is part of the product. `scripts/port_bundled_flows.mjs` exists only to reproducibly maintain the examples shipped in this repository.
