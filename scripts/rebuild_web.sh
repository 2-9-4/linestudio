#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if ! command -v emcmake >/dev/null 2>&1; then
  if [[ -f /mnt/files/sdks/emsdk/emsdk_env.sh ]]; then
    # The project's usual SDK location. A different activated SDK works too.
    set +u
    source /mnt/files/sdks/emsdk/emsdk_env.sh
    set -u
  else
    echo "Activate Emscripten (source /path/to/emsdk/emsdk_env.sh) first." >&2
    exit 1
  fi
fi

cmake --preset native-release
cmake --build --preset native-release
ctest --test-dir build/native-release --output-on-failure
node scripts/generate_catalog.mjs build/native-release/shade
./scripts/build_wasm.sh
cd web
npm ci
npm test
npm run build
echo "Native catalog, both WASM variants and web app rebuilt. Run npm run dev in web/."
