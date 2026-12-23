# Agent notes

## Adding or changing node types

The generated catalog and both WASM variants must match the native core.
From the repository root run:

```bash
bash scripts/rebuild_web.sh
```

This configures/builds/tests the native core, regenerates
`web/src/generated/catalog.json`, rebuilds both WASM variants, installs
web dependencies, runs web tests and builds the editor. It uses an
activated Emscripten SDK or the project's usual /mnt/files/sdks/emsdk path.
Restart Vite and reload the browser after changing the runtime.

`npm run build` alone does not rebuild the C++ runtime. The worker now
checks node type/version signatures at startup; CI also checks the full
native catalog against the checked-in JSON. WASM artifacts remain ignored
by Git and must be built locally or by CI.
