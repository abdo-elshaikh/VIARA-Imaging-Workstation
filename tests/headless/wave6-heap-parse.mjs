#!/usr/bin/env node
/**
 * wave6-heap-parse.mjs — re-parse heap snapshots already on disk.
 *
 * Companion to wave6-heap-diff.mjs: same aggregation/diff code
 * (heap-snapshot-lib.mjs), no browser run. Used when the capture run
 * finished but the parse needs re-doing (e.g. after fixing the
 * parser), or to diff a different pair of snapshots.
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave6 node tests/headless/wave6-heap-parse.mjs [before.heapsnapshot] [after.heapsnapshot]
 * Defaults: $TMPDIR/wave6-heap-before.heapsnapshot and
 * $TMPDIR/wave6-heap-after.heapsnapshot.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aggregateSnapshot, reportDiff } from './heap-snapshot-lib.mjs';

const TMP = process.env.TMPDIR || os.tmpdir();
const beforeFile = process.argv[2] ?? path.join(TMP, 'wave6-heap-before.heapsnapshot');
const afterFile = process.argv[3] ?? path.join(TMP, 'wave6-heap-after.heapsnapshot');
for (const f of [beforeFile, afterFile]) {
  if (!fs.existsSync(f)) {
    console.error(`snapshot not found: ${f}`);
    process.exit(2);
  }
}
const needles = ['1.2.826', 'VIARA-PHANTOM', 'Slice', 'audit', 'DICOM', 'imported', 'Viewer ready'];
console.log(`before: ${beforeFile} (${(fs.statSync(beforeFile).size / 1048576).toFixed(1)} MB)`);
console.log(`after:  ${afterFile} (${(fs.statSync(afterFile).size / 1048576).toFixed(1)} MB)`);
const before = aggregateSnapshot(beforeFile, needles);
const after = aggregateSnapshot(afterFile, needles);
reportDiff(before, after);
console.log('--- retained-string probes (string nodes containing needle) ---');
for (const needle of needles) {
  console.log(`  "${needle}": before=${before.needleHits.get(needle)} after=${after.needleHits.get(needle)}`);
}
