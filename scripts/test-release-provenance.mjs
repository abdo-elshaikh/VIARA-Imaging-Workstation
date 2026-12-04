#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import test from 'node:test';
import {
  downloadAndExtractArtifact,
  parseSha256Sums,
  validateArtifactIdentity,
  validateCandidateIdentity,
  validateProducerRun,
  verifyReleaseProvenance,
} from './verify-release-provenance.mjs';

const expectedCommit = 'a'.repeat(40);
const wrongCommit = 'b'.repeat(40);
const repository = 'abdo-elshaikh/VIARA-Imaging-Workstation';

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const [entryName, content] of entries) {
    const name = Buffer.from(entryName, 'utf8');
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const checksum = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    localOffset += local.length + compressed.length;
  }
  const payload = Buffer.concat(localParts);
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(payload.length, 16);
  return Buffer.concat([payload, centralDirectory, end]);
}

async function withArtifactServer(archive, callback) {
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      'content-type': 'application/zip',
      connection: 'close',
    });
    response.end(archive);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

test('requires the provenance workflow to target the exact expected release commit', () => {
  validateCandidateIdentity(expectedCommit, expectedCommit);
  assert.throws(
    () => validateCandidateIdentity(expectedCommit, wrongCommit),
    /release target does not match/,
  );
});

test('accepts a successful producer run only when repository, workflow, and source SHA match', () => {
  const run = {
    id: 123,
    repository: { full_name: repository },
    head_repository: { full_name: repository },
    head_sha: expectedCommit,
    workflow_id: 7,
    status: 'completed',
    conclusion: 'success',
    run_number: 4,
    event: 'workflow_dispatch',
  };
  assert.equal(
    validateProducerRun(run, {
      runId: 123,
      repository,
      workflowId: 7,
      workflowPath: '.github/workflows/build-verify.yml',
      expectedCommit,
      expectedHeadSha: expectedCommit,
    }).conclusion,
    'success',
  );
  assert.throws(
    () => validateProducerRun({ ...run, conclusion: 'failure' }, {
      runId: 123,
      repository,
      workflowId: 7,
      workflowPath: '.github/workflows/build-verify.yml',
      expectedCommit,
      expectedHeadSha: expectedCommit,
    }),
    /not successfully completed/,
  );
});

test('rejects a validly checksummed artifact produced from the wrong commit', () => {
  const artifact = {
    id: 456,
    name: 'viewer-dist',
    expired: false,
    digest: `sha256:${'c'.repeat(64)}`,
    workflow_run: {
      id: 123,
      repository_id: 99,
      head_repository_id: 99,
      head_sha: wrongCommit,
    },
  };
  assert.throws(
    () => validateArtifactIdentity(artifact, {
      name: 'viewer-dist',
      runId: 123,
      repositoryId: 99,
      expectedCommit,
    }),
    /produced from a different commit/,
  );
});

test('rejects malformed or unsafe checksum entries', () => {
  assert.deepEqual(parseSha256Sums(`${'d'.repeat(64)}  ./assets/main.js\n`), [
    { sha256: 'd'.repeat(64), path: 'assets/main.js' },
  ]);
  assert.throws(
    () => parseSha256Sums(`${'d'.repeat(64)}  ../outside.exe`),
    /unsafe path/,
  );
});

test('downloads, verifies, and extracts a compressed artifact ZIP', async () => {
  const archive = makeZip([['assets/viewer.js', 'qualified viewer']]);
  const root = mkdtempSync(path.join(os.tmpdir(), 'viara-provenance-test-'));
  try {
    await withArtifactServer(archive, async (apiBase) => {
      const result = await downloadAndExtractArtifact(
        apiBase,
        'test-token',
        repository,
        {
          artifactId: 456,
          name: 'viewer-dist',
          digest: `sha256:${createHash('sha256').update(archive).digest('hex')}`,
        },
        root,
      );
      assert.equal(readFileSync(path.join(result.directory, 'assets', 'viewer.js'), 'utf8'), 'qualified viewer');
      assert.equal(result.archiveSha256, `sha256:${createHash('sha256').update(archive).digest('hex')}`);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rejects traversal paths in a digest-valid artifact ZIP', async () => {
  const archive = makeZip([['../outside.txt', 'must not escape']]);
  const root = mkdtempSync(path.join(os.tmpdir(), 'viara-provenance-test-'));
  const outside = `${root}-outside.txt`;
  try {
    await withArtifactServer(archive, async (apiBase) => {
      await assert.rejects(
        downloadAndExtractArtifact(
          apiBase,
          'test-token',
          repository,
          {
            artifactId: 457,
            name: 'viewer-dist',
            digest: `sha256:${createHash('sha256').update(archive).digest('hex')}`,
          },
          root,
        ),
        /unsafe path/,
      );
    });
    assert.equal(existsSync(outside), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// End-to-end provenance assembly against a fake GitHub API server.
// Shared by the positive test below and the electronRuntimeLicenses
// negative test: pass 'present' for the passing value, `undefined` to
// omit the field from the evidence, or any other string for a wrong
// value. On success the caller owns `root` (it is NOT removed here —
// the positive test asserts on files inside it first); on failure the
// temp directory is removed before the rejection propagates.
async function assembleBlockedCandidate({ windowsLicenses, linuxLicenses, osvReport } = {}) {
  const producerCommit = 'e'.repeat(40);
  const workflowFiles = {
    ci: 'ci.yml',
    build_verify: 'build-verify.yml',
    browser_regression: 'browser-regression.yml',
    windows: 'package-windows.yml',
    linux: 'package-linux.yml',
  };
  const runIds = {
    ci: 301,
    build_verify: 302,
    browser_regression: 303,
    windows: 304,
    linux: 305,
  };
  const runArtifacts = new Map();
  const archives = new Map();
  let nextArtifactId = 700;
  const sha256 = (value) => createHash('sha256').update(value).digest('hex');
  const makeSums = (files) => Object.entries(files)
    .map(([name, content]) => `${sha256(content)}  ${name}`)
    .join('\n') + '\n';
  const evidence = (runId, workflow, extra) => ({
    sourceCommit: producerCommit,
    workflowRunId: runId,
    workflow,
    ...extra,
  });
  const addArtifact = (producerKey, name, files) => {
    const runId = runIds[producerKey];
    const archive = makeZip(Object.entries(files));
    const id = nextArtifactId++;
    const artifact = {
      id,
      name,
      expired: false,
      size_in_bytes: archive.length,
      repository_id: 99,
      digest: `sha256:${sha256(archive)}`,
      workflow_run: {
        id: runId,
        repository_id: 99,
        head_repository_id: 99,
        head_sha: producerCommit,
      },
    };
    const artifacts = runArtifacts.get(runId) ?? [];
    artifacts.push(artifact);
    runArtifacts.set(runId, artifacts);
    archives.set(id, archive);
  };
  const viewerFiles = { 'index.html': '<main>viewer</main>', 'assets/app.js': 'qualified-bundle' };
  const installerFiles = { 'VIARA-0.2.1-setup.exe': 'synthetic-installer' };
  const appImageFiles = { 'VIARA-0.2.1.AppImage': 'synthetic-appimage' };
  addArtifact('ci', 'osv-scan-results', {
    'osv-scan-results.json': JSON.stringify(
      osvReport ?? {
        generated: '2026-12-04T21:00:00.000Z',
        scopes: [
          {
            name: 'viewer',
            packagesQueried: 269,
            packagesWithVulns: 0,
            totalVulnHits: 0,
            bySeverity: {},
            findings: [],
          },
          {
            name: 'desktop',
            packagesQueried: 266,
            packagesWithVulns: 0,
            totalVulnHits: 0,
            bySeverity: {},
            findings: [],
          },
        ],
      },
    ),
  });
  addArtifact('build_verify', 'viewer-dist', viewerFiles);
  addArtifact('build_verify', 'viewer-dist-SHA256SUMS', {
    'dist-SHA256SUMS.txt': makeSums(viewerFiles),
  });
  addArtifact('build_verify', 'build-verify-evidence', {
    'verification-evidence.json': JSON.stringify(evidence(
      runIds.build_verify,
      '.github/workflows/build-verify.yml',
      {
        conclusion: 'success',
        checks: {
          productionBuildAndMount: 'success',
          cleanCheckoutAndNegativeControl: 'success',
          distributionChecksumManifest: 'present',
        },
      },
    )),
  });
  addArtifact('browser_regression', 'browser-regression-dist-hash', {
    'dist-hash.txt': `${'d'.repeat(32)}  assets/app.js\n${'e'.repeat(64)}  assets/app.js\n`,
  });
  addArtifact('windows', 'viara-desktop-windows-installer', installerFiles);
  addArtifact('windows', 'installer-SHA256SUMS', {
    'installer-SHA256SUMS.txt': makeSums(installerFiles),
  });
  addArtifact('windows', 'windows-package-evidence', {
    'verification-evidence.json': JSON.stringify(evidence(
      runIds.windows,
      '.github/workflows/package-windows.yml',
      {
        installer: {
          generated: true,
          cleanHostedRunnerInstall: 'passed',
          installedEmbeddedViewerMatchesQualifiedDistribution: 'passed',
          ...(windowsLicenses !== undefined ? { electronRuntimeLicenses: windowsLicenses } : {}),
          firstLaunchViewerMount: 'passed',
          ipcAbuseProbes: 'passed',
          navigationPolicyProbes: 'passed',
        },
        nativeQualification: { status: 'partial-not-qualified' },
      },
    )),
  });
  addArtifact('linux', 'viara-desktop-linux-appimage', appImageFiles);
  addArtifact('linux', 'appimage-SHA256SUMS', {
    'appimage-SHA256SUMS.txt': makeSums(appImageFiles),
  });
  addArtifact('linux', 'linux-package-evidence', {
    'verification-evidence.json': JSON.stringify(evidence(
      runIds.linux,
      '.github/workflows/package-linux.yml',
      {
        appImage: {
          generated: true,
          embeddedViewerMatchesQualifiedDistribution: 'success',
          ...(linuxLicenses !== undefined ? { electronRuntimeLicenses: linuxLicenses } : {}),
          extractAndRunSmoke: 'success',
        },
        nativeQualification: { status: 'partial-not-qualified' },
      },
    )),
  });

  const workflowIds = Object.fromEntries(
    Object.keys(workflowFiles).map((key, index) => [key, index + 10]),
  );
  const workflowKeyByFile = Object.fromEntries(
    Object.entries(workflowFiles).map(([key, file]) => [file, key]),
  );
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const workflowMatch = url.pathname.match(/\/actions\/workflows\/([^/]+)$/);
    const runMatch = url.pathname.match(/\/actions\/runs\/(\d+)(?:\/artifacts)?$/);
    const artifactMatch = url.pathname.match(/\/actions\/artifacts\/(\d+)\/zip$/);
    response.setHeader('connection', 'close');
    if (url.pathname === `/repos/${repository}`) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ full_name: repository, id: 99 }));
    } else if (workflowMatch) {
      const key = workflowKeyByFile[workflowMatch[1]];
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        id: workflowIds[key],
        path: `.github/workflows/${workflowMatch[1]}`,
      }));
    } else if (runMatch && url.pathname.endsWith('/artifacts')) {
      const artifacts = runArtifacts.get(Number(runMatch[1])) ?? [];
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ total_count: artifacts.length, artifacts }));
    } else if (runMatch) {
      const runId = Number(runMatch[1]);
      const key = Object.keys(runIds).find((candidate) => runIds[candidate] === runId);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        id: runId,
        repository: { full_name: repository },
        head_repository: { full_name: repository },
        head_sha: producerCommit,
        workflow_id: workflowIds[key],
        status: 'completed',
        conclusion: 'success',
        run_number: 1,
        event: 'workflow_dispatch',
      }));
    } else if (artifactMatch && archives.has(Number(artifactMatch[1]))) {
      response.writeHead(200, { 'content-type': 'application/zip' });
      response.end(archives.get(Number(artifactMatch[1])));
    } else {
      response.writeHead(404);
      response.end('not found');
    }
  });
  const root = mkdtempSync(path.join(os.tmpdir(), 'viara-provenance-e2e-'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  let succeeded = false;
  try {
    const result = await verifyReleaseProvenance({
      EXPECTED_COMMIT: producerCommit,
      GITHUB_SHA: producerCommit,
      GITHUB_REF: 'refs/heads/release-hardening/v0.2.1',
      GITHUB_REPOSITORY: repository,
      GH_TOKEN: 'test-token',
      GITHUB_API_URL: `http://127.0.0.1:${address.port}`,
      GITHUB_RUN_ID: '900',
      GITHUB_RUN_NUMBER: '2',
      PROVENANCE_OUTPUT_DIR: root,
      CI_RUN_ID: String(runIds.ci),
      CI_HEAD_SHA: producerCommit,
      BUILD_VERIFY_RUN_ID: String(runIds.build_verify),
      BUILD_VERIFY_HEAD_SHA: producerCommit,
      BROWSER_REGRESSION_RUN_ID: String(runIds.browser_regression),
      BROWSER_REGRESSION_HEAD_SHA: producerCommit,
      WINDOWS_RUN_ID: String(runIds.windows),
      WINDOWS_HEAD_SHA: producerCommit,
      LINUX_RUN_ID: String(runIds.linux),
      LINUX_HEAD_SHA: producerCommit,
    });
    succeeded = true;
    return { result, producerCommit, root };
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    if (!succeeded) rmSync(root, { recursive: true, force: true });
  }
}

test('assembles a blocked candidate only from successful same-commit producer runs', async () => {
  const { result, producerCommit, root } = await assembleBlockedCandidate({
    windowsLicenses: 'present',
    linuxLicenses: 'present',
  });
  try {
    assert.equal(result.manifest.sourceCommit, producerCommit);
    assert.equal(result.manifest.releaseReady, false);
    assert.equal(result.manifest.nativeQualification.windows, 'partial-not-qualified');
    assert.equal(result.manifest.nativeQualification.linux, 'partial-not-qualified');
    assert.equal(result.manifest.artifacts.viewerDistribution.files.length, 2);
    assert.ok(readFileSync(path.join(result.finalRoot, 'windows', 'VIARA-0.2.1-setup.exe')));
    assert.ok(readFileSync(path.join(result.finalRoot, 'linux', 'VIARA-0.2.1.AppImage')));
    assert.ok(readFileSync(path.join(result.finalRoot, 'verification-evidence', 'ci-osv-scan-results.json')));
    assert.ok(result.finalChecksums.length > 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rejects package evidence when electronRuntimeLicenses is missing or wrong', async () => {
  // Omitted field: the gate must reject, not silently pass.
  // (The untampered side stays 'present' so the rejection is
  // attributable to the omitted field.)
  await assert.rejects(
    assembleBlockedCandidate({ windowsLicenses: undefined, linuxLicenses: 'present' }),
    /Windows package evidence does not record/,
  );
  await assert.rejects(
    assembleBlockedCandidate({ windowsLicenses: 'present', linuxLicenses: undefined }),
    /Linux package evidence does not record/,
  );
  // Wrong value: anything other than 'present' must reject.
  await assert.rejects(
    assembleBlockedCandidate({ windowsLicenses: 'absent', linuxLicenses: 'present' }),
    /Windows package evidence does not record/,
  );
  await assert.rejects(
    assembleBlockedCandidate({ windowsLicenses: 'present', linuxLicenses: 'not-verified' }),
    /Linux package evidence does not record/,
  );
});

test('rejects CI dependency-scan evidence when OSV gate reports HIGH vulnerability or scanner error', async () => {
  await assert.rejects(
    assembleBlockedCandidate({
      windowsLicenses: 'present',
      linuxLicenses: 'present',
      osvReport: {
        generated: '2026-12-04T21:00:00.000Z',
        scopes: [
          {
            name: 'viewer',
            packagesQueried: 269,
            packagesWithVulns: 1,
            totalVulnHits: 1,
            bySeverity: { HIGH: 1 },
            findings: [
              {
                package: 'bad-pkg',
                version: '1.0.0',
                id: 'GHSA-high-9999',
                severity: {
                  band: 'HIGH',
                  cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
                },
              },
            ],
          },
          {
            name: 'desktop',
            packagesQueried: 266,
            packagesWithVulns: 0,
            totalVulnHits: 0,
            bySeverity: {},
            findings: [],
          },
        ],
      },
    }),
    /OSV security gate/,
  );

  await assert.rejects(
    assembleBlockedCandidate({
      windowsLicenses: 'present',
      linuxLicenses: 'present',
      osvReport: {
        generated: '2026-12-04T21:00:00.000Z',
        scopes: [
          { name: 'viewer', packagesQueried: 269, error: 'HTTP 503' },
          {
            name: 'desktop',
            packagesQueried: 266,
            packagesWithVulns: 0,
            totalVulnHits: 0,
            bySeverity: {},
            findings: [],
          },
        ],
      },
    }),
    /failed to scan/,
  );
});
