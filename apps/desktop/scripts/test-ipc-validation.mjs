#!/usr/bin/env node
/**
 * test-ipc-validation.mjs — unit tests for the desktop IPC validation
 * (B-04 / SEC-05, apps/desktop/src/dicomPathValidation.ts).
 *
 * Runs against the COMPILED module (apps/desktop/dist/) — run
 * `npm run build:main` first (the `test:ipc-validation` script does).
 * Plain node:test, no Electron: the module under test is pure.
 *
 * Fixtures are built in a temp dir: a real DICOM file (copied from
 * the synthetic large series, DICM magic intact), a renamed text
 * file, an extensionless DICOM copy, symlinks, and dotfiles.
 *
 * Usage: npm run test:ipc-validation   (from apps/desktop)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { assertDicomFileReadable, validateDicomPathString } = require(
  '../dist/dicomPathValidation.js',
);

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const REAL_DICOM = path.join(ROOT, 'datasets', 'synthetic-large-series', 'LARGE-0001.dcm');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-ipc-test-'));
const validDcm = path.join(tmp, 'valid.dcm');
fs.copyFileSync(REAL_DICOM, validDcm);
const validNoExt = path.join(tmp, 'valid-noext');
fs.copyFileSync(REAL_DICOM, validNoExt);
const validUpperExt = path.join(tmp, 'valid.DCM');
fs.copyFileSync(REAL_DICOM, validUpperExt);
const textAsDcm = path.join(tmp, 'fake.dcm');
fs.writeFileSync(textAsDcm, 'this is not a DICOM file\n'.repeat(20));
const textNoExt = path.join(tmp, 'fake-noext');
fs.writeFileSync(textNoExt, 'this is not a DICOM file\n'.repeat(20));
const tinyDcm = path.join(tmp, 'tiny.dcm');
fs.writeFileSync(tinyDcm, Buffer.alloc(100, 0)); // < 132 bytes, no magic
const dotDir = path.join(tmp, '.hidden');
fs.mkdirSync(dotDir);
const dotDirDcm = path.join(dotDir, 'archive.dcm');
fs.copyFileSync(REAL_DICOM, dotDirDcm);
const dotfileDcm = path.join(tmp, '.secret.dcm');
fs.copyFileSync(REAL_DICOM, dotfileDcm);
const sensitiveDirs = ['.ssh', '.gnupg', '.config'].map((d) => {
  const dir = path.join(tmp, d);
  fs.mkdirSync(dir);
  const f = path.join(dir, 'key.dcm');
  fs.copyFileSync(REAL_DICOM, f);
  return f;
});
const linkToValid = path.join(tmp, 'link.dcm');
fs.symlinkSync(validDcm, linkToValid);
const linkToPasswd = path.join(tmp, 'link-passwd.dcm');
fs.symlinkSync('/etc/passwd', linkToPasswd);

const allowListed = new Set(
  [validDcm, validNoExt, validUpperExt].map((p) => path.normalize(p)),
);

async function rejects(p, options, pattern) {
  await assert.rejects(() => assertDicomFileReadable(p, options), pattern);
}

test('accepts a dialog-chosen real DICOM file (.dcm)', async () => {
  await assertDicomFileReadable(validDcm, { allowedPaths: allowListed });
});

test('accepts an extensionless dialog-chosen DICOM file (magic is the check)', async () => {
  await assertDicomFileReadable(validNoExt, { allowedPaths: allowListed });
});

test('accepts an uppercase .DCM extension', async () => {
  await assertDicomFileReadable(validUpperExt, { allowedPaths: allowListed });
});

test('rejects a valid DICOM file that was NOT chosen in a dialog (allow-list)', async () => {
  await rejects(validDcm, { allowedPaths: new Set() }, /not chosen in a native file dialog/);
});

test('rejects a .dcm file without the DICM magic', async () => {
  const allowed = new Set([path.normalize(textAsDcm)]);
  await rejects(textAsDcm, { allowedPaths: allowed }, /not a DICOM file/);
});

test('rejects an extensionless non-DICOM file', async () => {
  const allowed = new Set([path.normalize(textNoExt)]);
  await rejects(textNoExt, { allowedPaths: allowed }, /not a DICOM file/);
});

test('rejects a truncated file (< 132 bytes, no magic)', async () => {
  const allowed = new Set([path.normalize(tinyDcm)]);
  await rejects(tinyDcm, { allowedPaths: allowed }, /not a DICOM file/);
});

test('rejects non-DICOM extensions even with valid magic', async () => {
  const txt = path.join(tmp, 'valid.txt');
  fs.copyFileSync(REAL_DICOM, txt);
  const allowed = new Set([path.normalize(txt)]);
  await rejects(txt, { allowedPaths: allowed }, /only DICOM files are readable/);
});

test('accepts a DICOM under a benign dot-directory (A6-07: .hidden is not sensitive)', async () => {
  const allowed = new Set([path.normalize(dotDirDcm)]);
  await assertDicomFileReadable(dotDirDcm, { allowedPaths: allowed });
});

test('rejects dotfiles (hidden file name, whatever the directory)', async () => {
  const allowed = new Set([path.normalize(dotfileDcm)]);
  await rejects(dotfileDcm, { allowedPaths: allowed }, /dotfile/);
});

test('rejects sensitive dot-directories (.ssh, .gnupg, .config — A6-07)', async () => {
  for (const f of sensitiveDirs) {
    const allowed = new Set([path.normalize(f)]);
    await rejects(f, { allowedPaths: allowed }, /sensitive dot-directory/);
  }
});

test('rejects symlinks (to a valid DICOM and to /etc/passwd)', async () => {
  const allowed = new Set([path.normalize(linkToValid), path.normalize(linkToPasswd)]);
  await rejects(linkToValid, { allowedPaths: allowed }, /symlinks are not readable/);
  await rejects(linkToPasswd, { allowedPaths: allowed }, /symlinks are not readable/);
});

test('rejects relative paths and traversal', async () => {
  assert.throws(() => validateDicomPathString('relative/path.dcm'), /must be absolute/);
  assert.throws(() => validateDicomPathString('../../etc/passwd'), /must be absolute/);
  assert.throws(() => validateDicomPathString(''), /non-empty string/);
  assert.throws(() => validateDicomPathString(42), /non-empty string/);
  assert.throws(() => validateDicomPathString('/tmp/x\0.dcm'), /NUL byte/);
  // An existing extensionless non-DICOM file passes the string checks
  // and is refused by the magic check instead — the extension rule alone
  // cannot tell an extensionless non-DICOM file from a DICOM one.
  const extensionlessTarget = process.platform === 'win32' ? textNoExt : '/etc/passwd';
  const allowed = new Set([path.normalize(extensionlessTarget)]);
  await rejects(extensionlessTarget, { allowedPaths: allowed }, /not a DICOM file/);
});

test('rejects a file over the size cap (small override cap)', async () => {
  await rejects(validDcm, { allowedPaths: allowListed, maxBytes: 100 }, /too large/);
});

test('rejects a directory', async () => {
  const allowed = new Set([path.normalize(tmp)]);
  await rejects(tmp, { allowedPaths: allowed }, /only DICOM files are readable|not a file/);
});
