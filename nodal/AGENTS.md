# Agent notes

## Adding or changing node types

Node availability in the browser depends on both the generated catalog and the WASM runtime. When a node is added or its type key changes:

1. Rebuild the native `shade` executable and regenerate `web/src/generated/catalog.json` with `node scripts/generate_catalog.mjs build/native-release/shade`.
2. Rebuild both WASM variants with `source /mnt/files/sdks/emsdk/emsdk_env.sh && ./scripts/build_wasm.sh`.
3. Run `npm run build` in `web`.

`npm run build` only compiles the web app; it does not rebuild the C++ WASM runtime. Updating the catalog without refreshing the WASM files can make the editor show a node that the runtime rejects with `unknown node type`.

The Spirograph change exposed this missed step: I refreshed the catalog and native executable but initially left both browser WASM files stale. Both WASM variants have now been rebuilt and copied into `web/public/wasm/`.
