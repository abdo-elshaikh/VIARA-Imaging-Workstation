#!/usr/bin/env node
/**
 * test-mount-gate.mjs — CI-01 regression suite for scripts/mount-gate.mjs.
 * Verifies all 7 required mount-gate scenarios without bypassing failures:
 *  1. Clean checkout without dist/ (removes dist/ before running mount-gate)
 *  2. Existing valid dist/ (--skip-build)
 *  3. Missing dist/ with --skip-build (must fail exit != 0)
 *  4. Failed production build (isolated temp viewer with failing build; must fail exit != 0)
 *  5. Corrupted JavaScript bundle (syntax error in copied dist; must fail exit != 0)
 *  6. Runtime mount failure (empty #root / missing Viewer ready; must fail exit != 0)
 *  7. Successful production mount via npm run build:verified (must exit 0)
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOUNT_GATE = path.join(ROOT, 'scripts', 'mount-gate.mjs');
const VIEWER_DIR = path.join(ROOT, 'apps', 'viewer');
const DIST_DIR = path.join(VIEWER_DIR, 'dist');

function runNode(args, cwd = ROOT) {
  return spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf-8',
  });
}

function parseGateResult(stdout) {
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('MOUNT_GATE_RESULT '));
  assert.ok(line, `expected MOUNT_GATE_RESULT line in stdout, got:\n${stdout}`);
  return JSON.parse(line.slice('MOUNT_GATE_RESULT '.length));
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-mount-gate-test-'));

try {
  // 1. Clean checkout without dist/
  console.log('[1/7] Clean checkout without dist/ ...');
  if (fs.existsSync(DIST_DIR)) {
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
  }
  const r1 = runNode([MOUNT_GATE]);
  assert.equal(r1.status, 0, `expected exit 0 on clean checkout, got ${r1.status}\n${r1.stdout}\n${r1.stderr}`);
  const j1 = parseGateResult(r1.stdout);
  assert.equal(j1.mounted, true);
  assert.deepEqual(j1.pageErrors, []);
  console.log('  PASS');

  // 2. Existing valid dist/ with --skip-build
  console.log('[2/7] Existing valid dist/ (--skip-build) ...');
  const r2 = runNode([MOUNT_GATE, '--skip-build']);
  assert.equal(r2.status, 0, `expected exit 0 with valid existing dist, got ${r2.status}\n${r2.stdout}`);
  const j2 = parseGateResult(r2.stdout);
  assert.equal(j2.mounted, true);
  console.log('  PASS');

  // 3. Missing dist/ with --skip-build
  console.log('[3/7] Missing dist/ with --skip-build ...');
  const missingDir = path.join(tmpRoot, 'does-not-exist');
  const r3 = runNode([MOUNT_GATE, '--skip-build', '--dist', missingDir]);
  assert.notEqual(r3.status, 0, 'missing dist with --skip-build MUST fail');
  const j3 = parseGateResult(r3.stdout);
  assert.equal(j3.mounted, false);
  assert.match(j3.pageErrors[0] ?? '', /dist not found/i);
  console.log('  PASS');

  // 4. Failed production build (isolated temp viewer project)
  console.log('[4/7] Failed production build ...');
  const badViewer = path.join(tmpRoot, 'bad-viewer');
  fs.mkdirSync(badViewer, { recursive: true });
  fs.writeFileSync(
    path.join(badViewer, 'package.json'),
    JSON.stringify({ name: 'bad-viewer', private: true, scripts: { build: 'node -e "process.exit(2)"' } }),
  );
  const r4 = runNode([MOUNT_GATE, '--viewer-dir', badViewer]);
  assert.notEqual(r4.status, 0, 'failed production build MUST fail mount-gate');
  const j4 = parseGateResult(r4.stdout);
  assert.equal(j4.mounted, false);
  assert.match(j4.pageErrors[0] ?? '', /viewer build failed/i);
  console.log('  PASS');

  // 5. Corrupted JavaScript bundle
  console.log('[5/7] Corrupted JavaScript bundle ...');
  const corruptDist = path.join(tmpRoot, 'corrupt-dist');
  fs.cpSync(DIST_DIR, corruptDist, { recursive: true });
  const jsFiles = fs.readdirSync(path.join(corruptDist, 'assets')).filter((f) => /^index-.*\.js$/.test(f));
  assert.ok(jsFiles.length >= 1, 'expected index-*.js in dist/assets');
  fs.writeFileSync(path.join(corruptDist, 'assets', jsFiles[0]), 'const brokenSyntax = ;;;');
  const r5 = runNode([MOUNT_GATE, '--skip-build', '--dist', corruptDist, '--timeout-ms', '4000']);
  assert.notEqual(r5.status, 0, 'corrupted JS bundle MUST fail mount-gate');
  const j5 = parseGateResult(r5.stdout);
  assert.equal(j5.mounted, false);
  console.log('  PASS');

  // 6. Runtime mount failure (valid JS syntax, throws on mount and leaves #root empty)
  console.log('[6/7] Runtime mount failure ...');
  const runtimeFailDist = path.join(tmpRoot, 'runtime-fail-dist');
  fs.cpSync(DIST_DIR, runtimeFailDist, { recursive: true });
  fs.writeFileSync(
    path.join(runtimeFailDist, 'assets', jsFiles[0]),
    'window.addEventListener("DOMContentLoaded", () => { throw new Error("simulated mount crash"); }); throw new Error("simulated mount crash");',
  );
  const r6 = runNode([MOUNT_GATE, '--skip-build', '--dist', runtimeFailDist, '--timeout-ms', '3000']);
  assert.notEqual(r6.status, 0, 'runtime mount failure MUST fail mount-gate');
  const j6 = parseGateResult(r6.stdout);
  assert.equal(j6.mounted, false);
  console.log('  PASS');

  // 7. Successful production mount via npm run build:verified
  console.log('[7/7] Successful production mount (npm run build:verified) ...');
  const r7 = spawnSync('npm', ['run', 'build:verified'], {
    cwd: VIEWER_DIR,
    encoding: 'utf-8',
    shell: process.platform === 'win32',
  });
  assert.equal(r7.status, 0, `expected exit 0 from build:verified, got ${r7.status}\n${r7.stdout}\n${r7.stderr}`);
  const j7 = parseGateResult(r7.stdout);
  assert.equal(j7.mounted, true);
  assert.equal(j7.rootChildren, 1);
  assert.deepEqual(j7.pageErrors, []);
  console.log('  PASS');

  console.log('ALL 7 MOUNT-GATE REGRESSION CHECKS PASSED');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
