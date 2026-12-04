#!/usr/bin/env node
/**
 * check-validation-mirrors.mjs — VIARA/validation mirror policy check.
 *
 * Policy (see VIARA/validation/MIRROR_POLICY.md): the two directories
 *   VIARA/validation/datasets        <- frozen copy of datasets/
 *   VIARA/validation/automated-tests <- frozen copy of tests/headless/
 * are FROZEN Phase 5 snapshots — the record of exactly what was run
 * against the v0.2.0 final dist (index-CdvEGHc6.js). They are NOT live
 * mirrors: the live sources have moved on (v0.2.1 hardening), and the
 * frozen copies must not be silently edited to match, nor edited at all.
 *
 * This script enforces that policy with two checks:
 *
 *   A. Frozen integrity — every file under the two mirror directories
 *      must match the sha256 recorded in
 *      scripts/validation-mirror-baseline.json. Any changed, added, or
 *      removed mirror file FAILS. (Re-freezing is a deliberate act: run
 *      with --write-baseline and update MIRROR_POLICY.md in the same
 *      change.)
 *
 *   B. Source sync — every mirror file that also exists in its live
 *      source directory must be byte-identical, UNLESS it is listed in
 *      EXPECTED_DIVERGENCE below. Those four files are the frozen
 *      Phase 5 harness versions; the live harnesses were intentionally
 *      changed afterwards by the v0.2.1 hardening commits. Any NEW
 *      divergence FAILS.
 *
 * Mirror-only files (frozen-only artifacts such as the Phase 5 probe
 * scripts and the mirror READMEs) and live-only files (harnesses and
 * fixtures added after the freeze) are reported as information only.
 *
 * Generated DICOM binaries are excluded from the datasets mirror by
 * design (.gitignore: VIARA/validation/datasets/** — *.dcm and DICOMDIR
 * entries — 528+ MiB of duplicates, reproducible from datasets/
 * via the generator scripts). This script skips those paths too, so a
 * locally regenerated fixture tree does not trip the check.
 *
 * Dependency-free (node builtins only).
 *
 * Usage:
 *   node scripts/check-validation-mirrors.mjs [--write-baseline]
 *   Exit 0 = PASS, exit 1 = FAIL.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(repoRoot, 'scripts', 'validation-mirror-baseline.json');

// Mirror dir (repo-relative) -> live source dir (repo-relative).
const MIRRORS = [
  { mirror: 'VIARA/validation/datasets', source: 'datasets' },
  { mirror: 'VIARA/validation/automated-tests', source: 'tests/headless' },
];

// Paths ignored inside the datasets mirror (gitignored generated
// binaries — see .gitignore lines 25-27). Never part of the baseline.
const DATASETS_MIRROR_IGNORED = [/\.dcm$/i, /(^|\/)DICOMDIR$/];

// Mirror files that legitimately differ from their live source.
// The mirror holds the FROZEN Phase 5 version; the live file was
// changed afterwards by a v0.2.1 hardening commit. Do not "fix" the
// mirror to match — that would rewrite the frozen record.
const EXPECTED_DIVERGENCE = {
  'VIARA/validation/automated-tests/flip-rotate-pixel-diff.mjs':
    'Frozen Phase 5 version (viewport-element screenshots, no --inset). '
    + 'Live changed by cea2517 (close Transform popover), 845a7f06 '
    + '(canvas-only screenshots), 4715c13 (blanket --inset 40), '
    + 'Phase 1 v0.2.1 (inset removed; popover closed + aria-expanded '
    + 'poll before screenshot, full-canvas comparison), and Wave 3 '
    + '(capture flip-rotate-mpr-avgip.png immediately after AvgIP checks '
    + 'instead of after MinIP).',
  'VIARA/validation/automated-tests/milestone-c-check.mjs':
    'Frozen Phase 5 version (substring distance assertion). Live '
    + 'tightened by 687e9d2 (parsed calibrated distance, |valueMm-50|<=0.1).',
  'VIARA/validation/automated-tests/milestone-f-check.mjs':
    'Frozen Phase 5 version (no render wait). Live gained dbbfb6e0 '
    + '(wait for comparison viewport render before asserting).',
  'VIARA/validation/automated-tests/wave2-check.mjs':
    'Frozen Phase 5 version. Live changed by Phase 1 v0.2.1 '
    + '(deterministic cancel test: 600 ms DICOMweb delay + in-flight '
    + 'assertion, frame-count detector requires loaded study text).',
  'VIARA/validation/automated-tests/modes-check.mjs':
    'Frozen Phase 5 version (Linux-only fuser/python3 harness). '
    + 'Live updated in Wave 2 to guard fuser on win32, use Node http '
    + 'server instead of python3, and use python on win32 without altering assertions.',
};

const toPosix = (p) => p.split(path.sep).join('/');
const sha256File = (abs) => createHash('sha256').update(fs.readFileSync(abs)).digest('hex');

function walkMirror(mirrorRel) {
  const root = path.join(repoRoot, mirrorRel);
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = toPosix(path.relative(repoRoot, abs));
      if (entry.isDirectory()) {
        if (mirrorRel === 'VIARA/validation/datasets' && entry.name === 'DICOMDIR') continue;
        walk(abs);
      } else if (entry.isFile()) {
        if (mirrorRel === 'VIARA/validation/datasets'
          && DATASETS_MIRROR_IGNORED.some((re) => re.test(rel))) continue;
        out.push(rel);
      }
    }
  };
  walk(root);
  return out.sort();
}

function headSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function loadBaseline() {
  if (!fs.existsSync(baselinePath)) return null;
  return JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
}

function writeBaseline(files) {
  const baseline = {
    frozenAt: new Date().toISOString().slice(0, 10),
    frozenCommit: headSha(),
    note: 'Frozen Phase 5 snapshot of VIARA/validation/datasets + '
      + 'VIARA/validation/automated-tests. Regenerate ONLY as part of a '
      + 'deliberate re-freeze (see VIARA/validation/MIRROR_POLICY.md).',
    files: Object.fromEntries(
      files.map((rel) => [rel, sha256File(path.join(repoRoot, rel))])),
  };
  fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  return baseline;
}

function main() {
  const failures = [];
  const notes = [];
  const writeBaselineMode = process.argv.includes('--write-baseline');

  const mirrorFiles = MIRRORS.flatMap(({ mirror }) => walkMirror(mirror));

  if (writeBaselineMode) {
    const baseline = writeBaseline(mirrorFiles);
    console.log(`Wrote baseline: ${toPosix(path.relative(repoRoot, baselinePath))}`);
    console.log(`  ${mirrorFiles.length} files, frozenCommit ${baseline.frozenCommit}`);
    console.log('  Now update VIARA/validation/MIRROR_POLICY.md to record the re-freeze,');
    console.log('  and commit the baseline + policy note together.');
    return 0;
  }

  const baseline = loadBaseline();
  if (!baseline) {
    console.log('FAIL: baseline file missing: scripts/validation-mirror-baseline.json');
    console.log('  Run: node scripts/check-validation-mirrors.mjs --write-baseline');
    return 1;
  }
  const baselineFiles = baseline.files ?? {};

  // --- Check A: frozen integrity -------------------------------------
  let intact = 0;
  for (const rel of mirrorFiles) {
    const actual = sha256File(path.join(repoRoot, rel));
    if (!(rel in baselineFiles)) {
      failures.push(`A NEW mirror file not in baseline: ${rel}`);
    } else if (baselineFiles[rel] !== actual) {
      failures.push(`A CHANGED mirror file (frozen snapshot edited): ${rel}`);
    } else {
      intact++;
    }
  }
  for (const rel of Object.keys(baselineFiles).sort()) {
    if (!mirrorFiles.includes(rel)) failures.push(`A REMOVED mirror file: ${rel}`);
  }

  // --- Check B: source sync ------------------------------------------
  let identical = 0;
  const divergedExpected = [];
  for (const rel of mirrorFiles) {
    const { mirror, source } = MIRRORS.find(({ mirror: m }) => rel.startsWith(`${m}/`));
    const sourceRel = rel.replace(`${mirror}/`, `${source}/`);
    const sourceAbs = path.join(repoRoot, sourceRel);
    if (!fs.existsSync(sourceAbs)) continue; // mirror-only file: info only
    const same = fs.readFileSync(path.join(repoRoot, rel)).equals(fs.readFileSync(sourceAbs));
    if (same) {
      identical++;
    } else if (rel in EXPECTED_DIVERGENCE) {
      divergedExpected.push(rel);
    } else {
      failures.push(`B NEW divergence from live source (not in EXPECTED_DIVERGENCE): ${rel}`);
    }
  }

  // --- Info: mirror-only / live-only ----------------------------------
  const mirrorOnly = [];
  for (const rel of mirrorFiles) {
    const { mirror, source } = MIRRORS.find(({ mirror: m }) => rel.startsWith(`${m}/`));
    if (!fs.existsSync(path.join(repoRoot, rel.replace(`${mirror}/`, `${source}/`)))) {
      mirrorOnly.push(rel);
    }
  }
  const liveOnlyCounts = MIRRORS.map(({ mirror, source }) => {
    const sourceRoot = path.join(repoRoot, source);
    let count = 0;
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '.venv') continue;
          walk(abs);
        } else if (entry.isFile()) {
          const mirrorRel = toPosix(path.relative(repoRoot, abs)).replace(`${source}/`, `${mirror}/`);
          if (!mirrorFiles.includes(mirrorRel)) count++;
        }
      }
    };
    walk(sourceRoot);
    return `${source}: ${count} live-only files`;
  });

  // --- Report ----------------------------------------------------------
  console.log('VIARA/validation mirror check');
  console.log(`  baseline: ${baseline.frozenAt ?? '?'} @ ${(baseline.frozenCommit ?? '?').slice(0, 12)}`
    + ` (${Object.keys(baselineFiles).length} files)`);
  console.log(`  A frozen integrity: ${intact}/${mirrorFiles.length} mirror files match baseline`);
  console.log(`  B source sync: ${identical} identical to live source`
    + `, ${divergedExpected.length} expected divergences (frozen Phase 5)`);
  for (const rel of divergedExpected) {
    console.log(`    expected divergence: ${rel}`);
    console.log(`      ${EXPECTED_DIVERGENCE[rel]}`);
  }
  console.log(`  info: ${mirrorOnly.length} mirror-only files (frozen-only artifacts)`);
  for (const rel of mirrorOnly) console.log(`    mirror-only: ${rel}`);
  console.log(`  info: ${liveOnlyCounts.join('; ')} (added after the freeze)`);
  notes.forEach((n) => console.log(`  note: ${n}`));

  if (failures.length > 0) {
    console.log(`FAIL (${failures.length}):`);
    for (const f of failures) console.log(`  - ${f}`);
    console.log('  See VIARA/validation/MIRROR_POLICY.md for how to resolve: either');
    console.log('  revert the mirror edit, or perform a deliberate re-freeze.');
    return 1;
  }
  console.log('PASS: mirrors are intact frozen snapshots; no unexpected drift.');
  return 0;
}

process.exit(main());
