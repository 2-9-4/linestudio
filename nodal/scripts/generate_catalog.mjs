#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.argv[2] || resolve(root, 'build/native-debug/shade');
const output = resolve(root, 'web/src/generated/catalog.json');
const generated = spawnSync(executable, ['catalog'], { encoding: 'utf8' });
const catalog = generated.stdout;
if (!catalog || generated.status !== 0) {
  throw generated.error || new Error(generated.stderr || 'catalog generation failed');
}
JSON.parse(catalog);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, catalog);
console.log(`Generated ${output}`);
