import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  enumerateDicomFolder,
  readValidatedDicomFile,
} from '../dist/dicomPathValidation.js';

function makeMinimalDicomBytes(payload = 'VIARA-TEST') {
  const buf = Buffer.alloc(132 + payload.length);
  buf.write('DICM', 128, 'ascii');
  buf.write(payload, 132, 'ascii');
  return buf;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-f019-f014-'));
let passed = 0;

async function run(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

try {
  // 1. TOCTOU-safe single-handle readValidatedDicomFile
  await run('readValidatedDicomFile reads valid allowed DICOM bytes via open handle', async () => {
    const dcmPath = path.join(tmp, 'slice1.dcm');
    const expected = makeMinimalDicomBytes('SLICE-001');
    fs.writeFileSync(dcmPath, expected);
    const allowed = new Set([path.normalize(dcmPath)]);
    const got = await readValidatedDicomFile(dcmPath, { allowedPaths: allowed });
    assert.deepEqual(Buffer.from(got), expected);
  });

  await run('readValidatedDicomFile refuses path not in allowedPaths', async () => {
    const dcmPath = path.join(tmp, 'unlisted.dcm');
    fs.writeFileSync(dcmPath, makeMinimalDicomBytes());
    await assert.rejects(
      () => readValidatedDicomFile(dcmPath, { allowedPaths: new Set() }),
      /not chosen in a native file dialog/,
    );
  });

  await run('readValidatedDicomFile refuses non-DICOM magic renamed to .dcm', async () => {
    const fakePath = path.join(tmp, 'fake.dcm');
    fs.writeFileSync(fakePath, Buffer.alloc(200, 0x41));
    const allowed = new Set([path.normalize(fakePath)]);
    await assert.rejects(
      () => readValidatedDicomFile(fakePath, { allowedPaths: allowed }),
      /missing DICM magic/,
    );
  });

  await run('readValidatedDicomFile refuses oversized file', async () => {
    const bigPath = path.join(tmp, 'big.dcm');
    fs.writeFileSync(bigPath, makeMinimalDicomBytes('X'.repeat(500)));
    const allowed = new Set([path.normalize(bigPath)]);
    await assert.rejects(
      () => readValidatedDicomFile(bigPath, { allowedPaths: allowed, maxBytes: 200 }),
      /file too large/,
    );
  });

  // 2. Bounded safe enumerateDicomFolder (F-019)
  const studyDir = path.join(tmp, 'study_folder');
  fs.mkdirSync(path.join(studyDir, 'series_a'), { recursive: true });
  fs.mkdirSync(path.join(studyDir, 'level1', 'level2', 'level3'), { recursive: true });
  fs.writeFileSync(path.join(studyDir, 'img1.dcm'), makeMinimalDicomBytes('A'));
  fs.writeFileSync(path.join(studyDir, 'series_a', 'img2.dicom'), makeMinimalDicomBytes('B'));
  fs.writeFileSync(path.join(studyDir, 'series_a', 'IM0003'), makeMinimalDicomBytes('C')); // extensionless DICOM
  fs.writeFileSync(path.join(studyDir, 'readme.txt'), 'not dicom');
  fs.writeFileSync(path.join(studyDir, 'bad.dcm'), Buffer.alloc(200, 0x42));
  fs.writeFileSync(path.join(studyDir, '.hidden.dcm'), makeMinimalDicomBytes('H'));
  fs.writeFileSync(path.join(studyDir, 'level1', 'level2', 'level3', 'deep.dcm'), makeMinimalDicomBytes('DEEP'));

  await run('enumerateDicomFolder collects valid nested DICOM files and skips unsupported/dotfiles', async () => {
    const res = await enumerateDicomFolder(studyDir, { maxDepth: 4, maxFiles: 100 });
    assert.equal(res.files.length, 4);
    assert.equal(res.truncated, false);
    assert.ok(res.skippedUnsupported >= 3, `expected >=3 skippedUnsupported, got ${res.skippedUnsupported}`);
  });

  await run('enumerateDicomFolder enforces maxDepth limit and marks truncated', async () => {
    const res = await enumerateDicomFolder(studyDir, { maxDepth: 1, maxFiles: 100 });
    assert.equal(res.files.length, 3); // img1.dcm, series_a/img2.dicom, series_a/IM0003 (not level1/level2/level3/deep.dcm)
    assert.equal(res.truncated, true);
  });

  await run('enumerateDicomFolder enforces maxFiles cap and marks truncated', async () => {
    const res = await enumerateDicomFolder(studyDir, { maxDepth: 4, maxFiles: 2 });
    assert.equal(res.files.length, 2);
    assert.equal(res.truncated, true);
  });

  await run('enumerateDicomFolder enforces maxTotalBytes cap and marks truncated', async () => {
    const res = await enumerateDicomFolder(studyDir, { maxDepth: 4, maxTotalBytes: 270 });
    assert.equal(res.files.length, 2);
    assert.equal(res.truncated, true);
  });

  await run('enumerateDicomFolder refuses sensitive dot-directory (.ssh)', async () => {
    const sshDir = path.join(tmp, '.ssh');
    fs.mkdirSync(sshDir, { recursive: true });
    await assert.rejects(
      () => enumerateDicomFolder(sshDir),
      /sensitive dot-directory/,
    );
  });

  // 3. Windows pathToFileURL construction (F-014)
  await run('pathToFileURL handles Windows drive letters, spaces, Unicode, and reserved chars', async () => {
    const samples = [
      'C:\\Program Files\\VIARA Workstation\\viewer-dist\\index.html',
      'D:\\أطباء الأشعة\\study #1 (50%)\\index.html',
    ];
    for (const p of samples) {
      const u = pathToFileURL(p);
      u.search = '?mode=desktop';
      assert.ok(u.href.startsWith('file:///'), `expected file:/// prefix: ${u.href}`);
      assert.equal(u.searchParams.get('mode'), 'desktop');
      assert.ok(!u.pathname.includes('#'), 'hash must be percent-encoded in pathname');
    }
  });

  console.log(`\nDesktop F-014/F-019 tests: ${passed}/${passed} PASS`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
