#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v emcmake >/dev/null 2>&1; then
  echo "emcmake was not found. Activate an Emscripten SDK environment first." >&2
  exit 1
fi

build_variant() {
  local variant="$1"
  local threads="$2"
  local build_dir="${project_root}/build/wasm-${variant}"
  local output_dir="${project_root}/web/public/wasm/${variant}"

  emcmake cmake -S "${project_root}" -B "${build_dir}" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DSHADE_BUILD_TESTS=OFF \
    -DSHADE_WASM_THREADS="${threads}"
  cmake --build "${build_dir}" --target shade_wasm
  mkdir -p "${output_dir}"
  find "${output_dir}" -maxdepth 1 -type f -delete
  find "${build_dir}" -maxdepth 1 -type f \
    \( -name 'shade_wasm.mjs' -o -name 'shade_wasm.wasm' -o -name 'shade_wasm.worker.js' \) \
    -exec cp {} "${output_dir}/" \;
}

build_variant single OFF
build_variant threaded ON

echo "WASM artifacts written to web/public/wasm/{single,threaded}"
