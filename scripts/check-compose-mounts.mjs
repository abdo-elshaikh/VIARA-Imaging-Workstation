#!/usr/bin/env node
/**
 * check-compose-mounts.mjs — compose lint check (A6-05).
 *
 * Fails (exit 1) when any service in deployment/docker-compose.yml
 * bind-mounts the REPO ROOT (or anything above it) into a container.
 * The mock profile used to mount `../:/app:ro` — the whole project
 * tree, read-only — so any future .env, key, or reference-repo file
 * would have been visible inside the container. The mock now mounts
 * only datasets/ + its own script (see the mock-gateway service).
 *
 * Dependency-free: a small line-based scan of the compose file (no
 * YAML parser in this repo). It tracks the current service (2-space
 * keys under `services:`) and the entries under each `volumes:` list.
 * Named volumes (no slash/dot in the source) and mounts strictly
 * inside the repo are allowed; a source that resolves to the repo root
 * itself, or to any ancestor of it, is rejected.
 *
 * Usage: node scripts/check-compose-mounts.mjs
 *   (also run by the Wave 6 evidence pass; add to CI to keep A6-05 closed)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const COMPOSE = path.join(ROOT, 'deployment', 'docker-compose.yml');

const lines = fs.readFileSync(COMPOSE, 'utf8').split('\n');
const problems = [];
const mounts = [];
let inServices = false;
let service = null;
let inVolumes = false;

for (const line of lines) {
  if (/^services:\s*$/.test(line)) { inServices = true; continue; }
  if (/^\S/.test(line)) { inServices = false; service = null; inVolumes = false; continue; }
  if (!inServices) continue;
  const serviceMatch = line.match(/^  ([A-Za-z0-9_][A-Za-z0-9_-]*):\s*$/);
  if (serviceMatch) { service = serviceMatch[1]; inVolumes = false; continue; }
  if (/^    volumes:\s*$/.test(line)) { inVolumes = true; continue; }
  if (inVolumes) {
    const entry = line.match(/^\s+-\s+([^:]+):/);
    if (entry) {
      mounts.push({ service: service ?? '(unknown)', source: entry[1] });
      continue;
    }
    if (/^\S|^    [a-z]/.test(line) && !/^\s+-/.test(line)) inVolumes = false;
  }
}

for (const { service: svc, source } of mounts) {
  // Named volume (no path separator / leading dot): not a bind mount.
  if (!source.includes('/') && !source.startsWith('.')) continue;
  const resolved = path.resolve(path.dirname(COMPOSE), source);
  if (resolved === ROOT || ROOT.startsWith(resolved + path.sep)) {
    problems.push(`${svc}: bind-mounts the repo root (or above): ${source} -> ${resolved}`);
  }
}

if (problems.length > 0) {
  console.log('COMPOSE MOUNT CHECK: FAIL');
  for (const p of problems) console.log(`  ${p}`);
  process.exit(1);
}
console.log(
  `COMPOSE MOUNT CHECK: PASS (${mounts.length} volume entries, none mounts the repo root)`,
);
for (const { service: svc, source } of mounts) {
  console.log(`  ${svc}: ${source}`);
}
