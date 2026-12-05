import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  enumerateDicomFolder,
  ImportAuthorizationStore,
  readValidatedDicomFile,
} from '../dist/dicomPathValidation.js';

function makeMinimalDicomBytes(payload = 'VIARA-TEST') {
  const buf = Buffer.alloc(132 + payload.length);
  buf.write('DICM', 128, 'ascii');
  buf.write(payload, 132, 'ascii');
  return buf;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-f019-f014-v408-'));
let passed = 0;

async function run(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

try {
  // 1. Single-handle readValidatedDicomFile
  await run('readValidatedDicomFile reads valid allowed DICOM bytes via open handle', async () => {
    const dcmPath = path.join(tmp, 'slice1.dcm');
    const expected = makeMinimalDicomBytes('SLICE-001');
    fs.writeFileSync(dcmPath, expected);
    const store = new ImportAuthorizationStore();
    await store.registerFiles([dcmPath]);
    const got = await readValidatedDicomFile(dcmPath, { authorizationStore: store });
    assert.deepEqual(Buffer.from(got), expected);
  });

  await run('readValidatedDicomFile refuses path not in authorizationStore', async () => {
    const dcmPath = path.join(tmp, 'unlisted.dcm');
    fs.writeFileSync(dcmPath, makeMinimalDicomBytes());
    const store = new ImportAuthorizationStore();
    await assert.rejects(
      () => readValidatedDicomFile(dcmPath, { authorizationStore: store }),
      /not chosen in a native file dialog/,
    );
  });

  await run('readValidatedDicomFile refuses non-DICOM magic renamed to .dcm', async () => {
    const fakePath = path.join(tmp, 'fake.dcm');
    fs.writeFileSync(fakePath, Buffer.alloc(200, 0x41));
    const store = new ImportAuthorizationStore();
    await store.registerFiles([fakePath]);
    await assert.rejects(
      () => readValidatedDicomFile(fakePath, { authorizationStore: store }),
      /missing DICM magic/,
    );
  });

  await run('readValidatedDicomFile refuses oversized file', async () => {
    const bigPath = path.join(tmp, 'big.dcm');
    fs.writeFileSync(bigPath, makeMinimalDicomBytes('X'.repeat(500)));
    const store = new ImportAuthorizationStore();
    await store.registerFiles([bigPath]);
    await assert.rejects(
      () => readValidatedDicomFile(bigPath, { authorizationStore: store, maxBytes: 200 }),
      /file too large/,
    );
  });

  // 2. NEW-V4-08 — Reproduced intermediate-directory substitution boundary failure
  await run('NEW-V4-08: rejects read when intermediate folder is replaced by junction/symlink pointing outside selected root', async () => {
    const selectedRoot = path.join(tmp, 'v408_selected');
    const subDir = path.join(selectedRoot, 'sub');
    const outsideDir = path.join(tmp, 'v408_outside');
    fs.mkdirSync(subDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(subDir, 'target.dcm'), makeMinimalDicomBytes('INSIDE'));
    fs.writeFileSync(path.join(outsideDir, 'target.dcm'), makeMinimalDicomBytes('OUTSIDE'));

    const en = await enumerateDicomFolder(selectedRoot);
    assert.equal(en.files.length, 1);
    const store = new ImportAuthorizationStore();
    store.registerFolderEnumeration(en);

    // Substitute intermediate directory with junction (Windows) or symlink (POSIX)
    fs.rmSync(subDir, { recursive: true, force: true });
    fs.symlinkSync(outsideDir, subDir, process.platform === 'win32' ? 'junction' : 'dir');

    await assert.rejects(
      () => readValidatedDicomFile(en.files[0], { authorizationStore: store }),
      /symlink\/reparse point|escapes authorized folder root|substitution detected/,
    );
  });

  await run('NEW-V4-08: rejects read when authorized file is mutated/resized between enumeration and read', async () => {
    const mutRoot = path.join(tmp, 'v408_mutated');
    fs.mkdirSync(mutRoot, { recursive: true });
    const f = path.join(mutRoot, 'mut.dcm');
    fs.writeFileSync(f, makeMinimalDicomBytes('ORIGINAL'));
    const en = await enumerateDicomFolder(mutRoot);
    const store = new ImportAuthorizationStore();
    store.registerFolderEnumeration(en);

    // Mutate file size after enumeration
    fs.writeFileSync(f, makeMinimalDicomBytes('MUTATED-LONGER-PAYLOAD'));
    await assert.rejects(
      () => readValidatedDicomFile(en.files[0], { authorizationStore: store }),
      /file size changed|file identity changed/,
    );
  });

  await run('NEW-V4-08: rejects read after grant revocation and after TTL expiration', async () => {
    const ttlRoot = path.join(tmp, 'v408_ttl');
    fs.mkdirSync(ttlRoot, { recursive: true });
    const f = path.join(ttlRoot, 'slice.dcm');
    fs.writeFileSync(f, makeMinimalDicomBytes('TTL'));
    const en = await enumerateDicomFolder(ttlRoot);
    const store = new ImportAuthorizationStore();
    const baseTime = 1_700_000_000_000;
    const grantId = store.registerFolderEnumeration(en, { ttlMs: 5000, nowMs: baseTime });

    // Valid within TTL
    const okBytes = await readValidatedDicomFile(en.files[0], { authorizationStore: store, nowMs: baseTime + 1000 });
    assert.equal(okBytes.length, 135);

    // Expired past TTL
    await assert.rejects(
      () => readValidatedDicomFile(en.files[0], { authorizationStore: store, nowMs: baseTime + 6000 }),
      /expired or revoked/,
    );

    // Explicitly revoked before TTL
    assert.equal(store.revokeGrant(grantId), true);
    await assert.rejects(
      () => readValidatedDicomFile(en.files[0], { authorizationStore: store, nowMs: baseTime + 1000 }),
      /expired or revoked/,
    );
  });

  await run('NEW-V4-08: enforces cumulative actual bytes read cap across folder reads', async () => {
    const capRoot = path.join(tmp, 'v408_cap');
    fs.mkdirSync(capRoot, { recursive: true });
    fs.writeFileSync(path.join(capRoot, 'a.dcm'), makeMinimalDicomBytes('AAAAAAAAAA')); // 142 bytes
    fs.writeFileSync(path.join(capRoot, 'b.dcm'), makeMinimalDicomBytes('BBBBBBBBBB')); // 142 bytes
    const en = await enumerateDicomFolder(capRoot);
    assert.equal(en.files.length, 2);
    const store = new ImportAuthorizationStore();
    store.registerFolderEnumeration(en, { maxTotalBytes: 200 });

    // First read (142 bytes) succeeds
    await readValidatedDicomFile(en.files[0], { authorizationStore: store });
    // Second read (142 + 142 = 284 > 200) must be rejected
    await assert.rejects(
      () => readValidatedDicomFile(en.files[1], { authorizationStore: store }),
      /cumulative folder read limit exceeded/,
    );
  });

  if (process.platform === 'win32') {
    await run('NEW-V4-08 (Windows): rejects uppercase sensitive dot-directories (.SSH, .Config)', async () => {
      const upperSsh = path.join(tmp, '.SSH');
      fs.mkdirSync(upperSsh, { recursive: true });
      await assert.rejects(
        () => enumerateDicomFolder(upperSsh),
        /sensitive dot-directory/,
      );
      const upperCfg = path.join(tmp, '.Config', 'test.dcm');
      await assert.rejects(
        () => readValidatedDicomFile(upperCfg),
        /sensitive dot-directory/,
      );
    });
  }

  // 3. Bounded safe enumerateDicomFolder (F-019)
  const studyDir = path.join(tmp, 'study_folder');
  fs.mkdirSync(path.join(studyDir, 'series_a'), { recursive: true });
  fs.mkdirSync(path.join(studyDir, 'level1', 'level2', 'level3'), { recursive: true });
  fs.writeFileSync(path.join(studyDir, 'img1.dcm'), makeMinimalDicomBytes('A'));
  fs.writeFileSync(path.join(studyDir, 'series_a', 'img2.dicom'), makeMinimalDicomBytes('B'));
  fs.writeFileSync(path.join(studyDir, 'series_a', 'IM0003'), makeMinimalDicomBytes('C'));
  fs.writeFileSync(path.join(studyDir, 'readme.txt'), 'not dicom');
  fs.writeFileSync(path.join(studyDir, 'bad.dcm'), Buffer.alloc(200, 0x42));
  fs.writeFileSync(path.join(studyDir, '.hidden.dcm'), makeMinimalDicomBytes('H'));
  fs.writeFileSync(path.join(studyDir, 'level1', 'level2', 'level3', 'deep.dcm'), makeMinimalDicomBytes('DEEP'));

  await run('enumerateDicomFolder collects valid nested DICOM files and skips unsupported/dotfiles', async () => {
    const res = await enumerateDicomFolder(studyDir, { maxDepth: 4, maxFiles: 100 });
    assert.equal(res.files.length, 4);
    assert.equal(res.fileEntries.length, 4);
    assert.equal(res.truncated, false);
    assert.ok(res.skippedUnsupported >= 3);
  });

  await run('enumerateDicomFolder enforces maxDepth limit and marks truncated', async () => {
    const res = await enumerateDicomFolder(studyDir, { maxDepth: 1, maxFiles: 100 });
    assert.equal(res.files.length, 3);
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

  // 4. Windows pathToFileURL construction (F-014)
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

  console.log(`\nDesktop F-014/F-019/NEW-V4-08 tests: ${passed}/${passed} PASS`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
