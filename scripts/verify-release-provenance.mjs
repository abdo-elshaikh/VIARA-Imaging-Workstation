#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { inflateRawSync } from 'node:zlib';

const SHA256_RE = /^[0-9a-f]{64}$/i;
const COMMIT_RE = /^[0-9a-f]{40}$/i;
const MAX_ARTIFACT_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const MAX_ARCHIVE_ENTRY_BYTES = 512 * 1024 * 1024;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;

function fail(message) {
  throw new Error(`release provenance: ${message}`);
}

function normalizedRepo(repo) {
  return String(repo ?? '').toLowerCase();
}

export function validateCandidateIdentity(expectedCommit, workflowCommit) {
  if (!COMMIT_RE.test(String(expectedCommit ?? ''))) {
    fail('expected release commit must be a full 40-character SHA.');
  }
  if (!COMMIT_RE.test(String(workflowCommit ?? ''))) {
    fail('provenance workflow commit must be a full 40-character SHA.');
  }
  if (expectedCommit.toLowerCase() !== workflowCommit.toLowerCase()) {
    fail('release target does not match the commit that ran the provenance workflow.');
  }
}

export function validateProducerRun(run, {
  runId,
  repository,
  workflowId,
  workflowPath,
  expectedCommit,
  expectedHeadSha,
}) {
  if (!run || Number(run.id) !== Number(runId)) {
    fail(`producer run ID does not match the requested run ${runId}.`);
  }
  if (normalizedRepo(run.repository?.full_name) !== normalizedRepo(repository)) {
    fail(`producer run ${runId} is not owned by ${repository}.`);
  }
  if (normalizedRepo(run.head_repository?.full_name) !== normalizedRepo(repository)) {
    fail(`producer run ${runId} was not built from this repository's own source.`);
  }
  if (
    !COMMIT_RE.test(String(expectedHeadSha ?? '')) ||
    expectedHeadSha.toLowerCase() !== String(expectedCommit).toLowerCase()
  ) {
    fail(`producer head SHA input for run ${runId} does not match the expected release commit.`);
  }
  if (String(run.head_sha).toLowerCase() !== String(expectedCommit).toLowerCase()) {
    fail(`producer run ${runId} head SHA does not match the expected release commit.`);
  }
  if (Number(run.workflow_id) !== Number(workflowId)) {
    fail(`producer run ${runId} did not run the required workflow ${workflowPath}.`);
  }
  if (run.status !== 'completed' || run.conclusion !== 'success') {
    fail(`producer run ${runId} is not successfully completed.`);
  }
  return {
    runId: Number(run.id),
    workflowId: Number(run.workflow_id),
    workflowPath,
    headSha: String(run.head_sha).toLowerCase(),
    conclusion: run.conclusion,
    repository: run.repository.full_name,
    headRepository: run.head_repository.full_name,
    runNumber: run.run_number,
    event: run.event,
  };
}

export function validateArtifactIdentity(artifact, {
  name,
  runId,
  repositoryId,
  expectedCommit,
}) {
  if (!artifact || artifact.name !== name) {
    fail(`expected artifact "${name}" was not found in producer run ${runId}.`);
  }
  if (artifact.expired) {
    fail(`artifact "${name}" in run ${runId} has expired.`);
  }
  if (
    !Number.isSafeInteger(Number(artifact.id)) ||
    Number(artifact.workflow_run?.id) !== Number(runId)
  ) {
    fail(`artifact "${name}" is not tied to producer run ${runId}.`);
  }
  if (
    (artifact.repository_id !== undefined &&
      Number(artifact.repository_id) !== Number(repositoryId)) ||
    Number(artifact.workflow_run?.repository_id) !== Number(repositoryId) ||
    Number(artifact.workflow_run?.head_repository_id) !== Number(repositoryId)
  ) {
    fail(`artifact "${name}" is not owned and produced by the expected repository.`);
  }
  if (
    String(artifact.workflow_run?.head_sha).toLowerCase() !==
    String(expectedCommit).toLowerCase()
  ) {
    fail(`artifact "${name}" was produced from a different commit.`);
  }
  const digest = String(artifact.digest ?? '');
  if (!/^sha256:[0-9a-f]{64}$/i.test(digest)) {
    fail(`artifact "${name}" has no qualified SHA-256 archive digest.`);
  }
  return {
    artifactId: Number(artifact.id),
    name: artifact.name,
    digest: digest.toLowerCase(),
    sizeInBytes: Number(artifact.size_in_bytes),
    expired: false,
    producerRunId: Number(runId),
    sourceCommit: String(artifact.workflow_run.head_sha).toLowerCase(),
  };
}

export function selectUniqueArtifact(artifacts, expected) {
  const matches = artifacts.filter((artifact) => artifact.name === expected.name);
  if (matches.length !== 1) {
    fail(`producer run ${expected.runId} must contain exactly one "${expected.name}" artifact; found ${matches.length}.`);
  }
  return validateArtifactIdentity(matches[0], expected);
}

export function parseSha256Sums(text) {
  const entries = [];
  const seen = new Set();
  for (const [index, rawLine] of String(text).split(/\r?\n/).entries()) {
    if (!rawLine.trim()) continue;
    const match = rawLine.match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (!match) fail(`checksum line ${index + 1} is not a SHA-256 entry.`);
    const relativePath = match[2].trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (
      !relativePath ||
      path.posix.isAbsolute(relativePath) ||
      relativePath.split('/').some((part) => part === '..' || part === '')
    ) {
      fail(`checksum line ${index + 1} contains an unsafe path.`);
    }
    if (seen.has(relativePath)) fail(`checksum manifest repeats "${relativePath}".`);
    seen.add(relativePath);
    entries.push({ sha256: match[1].toLowerCase(), path: relativePath });
  }
  if (entries.length === 0) fail('checksum manifest is empty.');
  return entries;
}

export function listRegularFiles(root) {
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    fail(`artifact directory is missing: ${root}`);
  }
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) fail(`artifact contains a symbolic link: ${fullPath}`);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
      else fail(`artifact contains an unsupported file type: ${fullPath}`);
    }
  };
  visit(root);
  return files;
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function verifySha256Manifest(root, checksumText) {
  const entries = parseSha256Sums(checksumText);
  const expectedPaths = new Set(entries.map((entry) => entry.path));
  const actualFiles = listRegularFiles(root);
  const actualPaths = new Set(
    actualFiles.map((filePath) => path.relative(root, filePath).replace(/\\/g, '/')),
  );
  if (actualPaths.size !== expectedPaths.size) {
    fail(`checksum manifest has ${expectedPaths.size} entries but artifact contains ${actualPaths.size} files.`);
  }
  const verified = [];
  for (const entry of entries) {
    if (!actualPaths.has(entry.path)) {
      fail(`checksum manifest references missing file "${entry.path}".`);
    }
    const fullPath = path.resolve(root, ...entry.path.split('/'));
    const rootPath = path.resolve(root) + path.sep;
    if (!fullPath.startsWith(rootPath)) fail(`checksum path escapes artifact directory: ${entry.path}`);
    const actualHash = sha256File(fullPath);
    if (actualHash !== entry.sha256) {
      fail(`SHA-256 mismatch for "${entry.path}".`);
    }
    verified.push({
      path: entry.path,
      sha256: actualHash,
      bytes: statSync(fullPath).size,
    });
  }
  return verified.sort((a, b) => a.path.localeCompare(b.path));
}

export function findOneFile(root, basename) {
  const matches = listRegularFiles(root).filter((filePath) => path.basename(filePath) === basename);
  if (matches.length !== 1) {
    fail(`expected one ${basename} file in ${root}; found ${matches.length}.`);
  }
  return matches[0];
}

function safeArtifactName(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

const crc32Table = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  return crc >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crc32Table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safeZipPath(root, entryName) {
  const normalized = entryName.replace(/\\/g, '/');
  const parts = normalized.split('/');
  if (
    !normalized ||
    path.posix.isAbsolute(normalized) ||
    /^[a-zA-Z]:/.test(normalized) ||
    parts.some((part) => part === '..' || part === '.' || part === '')
  ) {
    fail(`artifact archive contains an unsafe path: ${entryName}`);
  }
  const fullPath = path.resolve(root, ...parts);
  const rootPath = path.resolve(root) + path.sep;
  if (!fullPath.startsWith(rootPath)) fail(`artifact archive path escapes its destination: ${entryName}`);
  return fullPath;
}

function extractZip(archivePath, destination) {
  const archiveSize = statSync(archivePath).size;
  if (archiveSize > MAX_ARTIFACT_ARCHIVE_BYTES) {
    fail(`artifact ZIP exceeds the ${MAX_ARTIFACT_ARCHIVE_BYTES}-byte archive limit.`);
  }
  const archive = readFileSync(archivePath);
  const searchStart = Math.max(0, archive.length - 65_557);
  let eocd = -1;
  for (let offset = archive.length - 22; offset >= searchStart; offset--) {
    if (
      archive.readUInt32LE(offset) === 0x06054b50 &&
      offset + 22 + archive.readUInt16LE(offset + 20) === archive.length
    ) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) fail(`artifact archive has no valid ZIP end record: ${archivePath}`);
  const entryCount = archive.readUInt16LE(eocd + 10);
  const diskNumber = archive.readUInt16LE(eocd + 4);
  const centralDiskNumber = archive.readUInt16LE(eocd + 6);
  const entriesOnDisk = archive.readUInt16LE(eocd + 8);
  const centralSize = archive.readUInt32LE(eocd + 12);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  if (
    diskNumber !== 0 ||
    centralDiskNumber !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    entryCount > 50_000 ||
    centralOffset + centralSize > eocd
  ) {
    fail('artifact ZIP64 or oversized central directory is unsupported.');
  }
  mkdirSync(destination, { recursive: true });
  let cursor = centralOffset;
  let totalUncompressedBytes = 0;
  const seen = new Set();
  for (let index = 0; index < entryCount; index++) {
    if (
      cursor + 46 > centralOffset + centralSize ||
      archive.readUInt32LE(cursor) !== 0x02014b50
    ) {
      fail(`artifact ZIP central directory entry ${index} is malformed.`);
    }
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const expectedCrc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const diskNumber = archive.readUInt16LE(cursor + 34);
    const externalAttributes = archive.readUInt32LE(cursor + 38);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    const next = nameEnd + extraLength + commentLength;
    if (next > archive.length || diskNumber !== 0) fail(`artifact ZIP entry ${index} is truncated or multi-disk.`);
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      fail('artifact ZIP64 entries are unsupported.');
    }
    if (uncompressedSize > MAX_ARCHIVE_ENTRY_BYTES) {
      fail(`artifact ZIP entry exceeds the per-file extraction limit: ${uncompressedSize} bytes.`);
    }
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      fail('artifact ZIP exceeds the total uncompressed extraction limit.');
    }
    if ((flags & 0x0001) !== 0) fail(`encrypted artifact ZIP entry is not allowed at index ${index}.`);
    const entryName = archive.toString('utf8', nameStart, nameEnd);
    const isDirectory = entryName.endsWith('/');
    const normalizedName = isDirectory ? entryName.slice(0, -1) : entryName;
    const outputPath = safeZipPath(destination, normalizedName);
    const collisionKey = process.platform === 'win32' ? normalizedName.toLowerCase() : normalizedName;
    if (seen.has(collisionKey)) fail(`artifact ZIP repeats path "${normalizedName}".`);
    seen.add(collisionKey);
    if (((externalAttributes >>> 16) & 0xf000) === 0xa000) {
      fail(`artifact ZIP contains a symbolic link: ${entryName}`);
    }
    if (isDirectory) {
      mkdirSync(outputPath, { recursive: true });
    } else {
      if (method !== 0 && method !== 8) fail(`unsupported ZIP compression method ${method} for ${entryName}.`);
      if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) {
        fail(`artifact ZIP local header is malformed for ${entryName}.`);
      }
      if (
        archive.readUInt16LE(localOffset + 6) !== flags ||
        archive.readUInt16LE(localOffset + 8) !== method
      ) {
        fail(`artifact ZIP local and central metadata differ for ${entryName}.`);
      }
      const localNameLength = archive.readUInt16LE(localOffset + 26);
      const localExtraLength = archive.readUInt16LE(localOffset + 28);
      const localNameStart = localOffset + 30;
      const localName = archive.toString('utf8', localNameStart, localNameStart + localNameLength);
      if (localName !== entryName) fail(`artifact ZIP local and central names differ for ${entryName}.`);
      const dataStart = localNameStart + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > archive.length) fail(`artifact ZIP payload is truncated for ${entryName}.`);
      const compressed = archive.subarray(dataStart, dataEnd);
      let contents;
      try {
        contents = method === 0
          ? Buffer.from(compressed)
          : inflateRawSync(compressed, { maxOutputLength: uncompressedSize + 1 });
      } catch (error) {
        fail(`artifact ZIP payload could not be decompressed for ${entryName}: ${error.message}`);
      }
      if (contents.length !== uncompressedSize || crc32(contents) !== expectedCrc) {
        fail(`artifact ZIP size or CRC check failed for ${entryName}.`);
      }
      mkdirSync(path.dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, contents, { flag: 'wx' });
    }
    cursor = next;
  }
  if (cursor !== centralOffset + centralSize) fail('artifact ZIP central directory size is inconsistent.');
}

export async function downloadAndExtractArtifact(apiBase, token, repository, artifact, outputRoot) {
  const base = path.join(outputRoot, 'downloads', safeArtifactName(artifact.name));
  const archivePath = `${base}.zip`;
  const extractPath = `${base}.files`;
  mkdirSync(path.dirname(base), { recursive: true });

  const response = await fetch(
    `${apiBase}/repos/${repository}/actions/artifacts/${artifact.artifactId}/zip`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'follow',
    },
  );
  if (!response.ok || !response.body) {
    fail(`could not download artifact ${artifact.artifactId} (${artifact.name}): HTTP ${response.status}.`);
  }

  const archiveHash = createHash('sha256');
  let downloadedBytes = 0;
  const hashStream = new Transform({
    transform(chunk, _encoding, callback) {
      downloadedBytes += chunk.length;
      if (downloadedBytes > MAX_ARTIFACT_ARCHIVE_BYTES) {
        callback(new Error(`artifact ZIP exceeds the ${MAX_ARTIFACT_ARCHIVE_BYTES}-byte download limit.`));
        return;
      }
      archiveHash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), hashStream, createWriteStream(archivePath, { flags: 'wx' }));
  const actualDigest = `sha256:${archiveHash.digest('hex')}`;
  if (actualDigest !== artifact.digest) {
    fail(`downloaded ZIP digest does not match GitHub's artifact digest for "${artifact.name}".`);
  }
  extractZip(archivePath, extractPath);
  listRegularFiles(extractPath);
  return { directory: extractPath, archivePath, archiveSha256: actualDigest };
}

export async function githubJson(apiBase, token, endpoint) {
  const response = await fetch(`${apiBase}${endpoint}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) fail(`GitHub API ${endpoint} returned HTTP ${response.status}.`);
  return response.json();
}

export async function listRunArtifacts(apiBase, token, repository, runId) {
  const artifacts = [];
  for (let page = 1; page <= 10; page++) {
    const result = await githubJson(
      apiBase,
      token,
      `/repos/${repository}/actions/runs/${runId}/artifacts?per_page=100&page=${page}`,
    );
    artifacts.push(...(result.artifacts ?? []));
    if (artifacts.length >= Number(result.total_count ?? artifacts.length)) return artifacts;
  }
  fail(`producer run ${runId} has too many artifact pages to verify.`);
}

function requireEnv(env, key) {
  const value = env[key];
  if (typeof value !== 'string' || value.trim() === '') fail(`required input ${key} is missing.`);
  return value.trim();
}

function evidenceForArtifact(directory, expectedCommit, producerRunId, expectedWorkflow) {
  const evidencePath = findOneFile(directory, 'verification-evidence.json');
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  if (String(evidence.sourceCommit).toLowerCase() !== expectedCommit.toLowerCase()) {
    fail(`verification evidence in run ${producerRunId} belongs to a different commit.`);
  }
  if (Number(evidence.workflowRunId) !== Number(producerRunId)) {
    fail(`verification evidence does not identify producer run ${producerRunId}.`);
  }
  if (evidence.workflow !== expectedWorkflow) {
    fail(`verification evidence does not identify expected workflow ${expectedWorkflow}.`);
  }
  return evidence;
}

function makeSourceSpec(env, key, workflowFile, artifactNames) {
  const prefix = key.toUpperCase();
  return {
    key,
    workflowFile,
    runId: requireEnv(env, `${prefix}_RUN_ID`),
    headSha: requireEnv(env, `${prefix}_HEAD_SHA`),
    artifactNames,
  };
}

async function verifyProducer(apiBase, token, repository, repositoryId, expectedCommit, spec, outputRoot) {
  const workflow = await githubJson(
    apiBase,
    token,
    `/repos/${repository}/actions/workflows/${spec.workflowFile}`,
  );
  const expectedWorkflowPath = `.github/workflows/${spec.workflowFile}`;
  if (workflow.path !== expectedWorkflowPath) {
    fail(`workflow identity mismatch for ${spec.workflowFile}.`);
  }
  const run = await githubJson(
    apiBase,
    token,
    `/repos/${repository}/actions/runs/${spec.runId}`,
  );
  const producer = validateProducerRun(run, {
    runId: spec.runId,
    repository,
    workflowId: workflow.id,
    workflowPath: workflow.path,
    expectedCommit,
    expectedHeadSha: spec.headSha,
  });
  const apiArtifacts = await listRunArtifacts(apiBase, token, repository, spec.runId);
  const artifacts = {};
  const extracted = {};
  for (const name of spec.artifactNames) {
    const artifact = selectUniqueArtifact(apiArtifacts, {
      name,
      runId: spec.runId,
      repositoryId,
      expectedCommit,
    });
    const archive = await downloadAndExtractArtifact(
      apiBase,
      token,
      repository,
      artifact,
      path.join(outputRoot, 'source-artifacts', spec.key),
    );
    artifacts[name] = { ...artifact, archiveSha256: archive.archiveSha256 };
    extracted[name] = archive.directory;
  }
  return { producer, artifacts, extracted };
}

function checksumArtifactContents(directory, checksumBasename) {
  const checksumPath = findOneFile(directory, checksumBasename);
  return {
    path: checksumBasename,
    sha256: sha256File(checksumPath),
    bytes: statSync(checksumPath).size,
    content: readFileSync(checksumPath, 'utf8'),
  };
}

function copyArtifactTree(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const filePath of listRegularFiles(source)) {
    const relative = path.relative(source, filePath);
    const target = path.join(destination, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(filePath, target);
  }
}

function createFinalChecksums(root) {
  const entries = listRegularFiles(root)
    .filter((filePath) => path.basename(filePath) !== 'SHA256SUMS.txt')
    .map((filePath) => ({
      path: path.relative(root, filePath).replace(/\\/g, '/'),
      sha256: sha256File(filePath),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const contents = entries.map(({ sha256, path: filePath }) => `${sha256}  ${filePath}`).join('\n') + '\n';
  writeFileSync(path.join(root, 'SHA256SUMS.txt'), contents, 'utf8');
  return entries;
}

export async function verifyReleaseProvenance(env = process.env) {
  const expectedCommit = requireEnv(env, 'EXPECTED_COMMIT').toLowerCase();
  validateCandidateIdentity(expectedCommit, requireEnv(env, 'GITHUB_SHA'));
  const repository = requireEnv(env, 'GITHUB_REPOSITORY');
  const token = requireEnv(env, 'GH_TOKEN');
  const apiBase = env.GITHUB_API_URL ?? 'https://api.github.com';
  const outputRoot = path.resolve(env.PROVENANCE_OUTPUT_DIR ?? 'provenance-output');
  if (existsSync(outputRoot) && readdirSync(outputRoot).length > 0) {
    fail(`output directory must be empty: ${outputRoot}`);
  }
  mkdirSync(outputRoot, { recursive: true });

  const repositoryInfo = await githubJson(apiBase, token, `/repos/${repository}`);
  if (normalizedRepo(repositoryInfo.full_name) !== normalizedRepo(repository)) {
    fail('repository ownership does not match GITHUB_REPOSITORY.');
  }
  const sourceSpecs = [
    makeSourceSpec(env, 'ci', 'ci.yml', ['osv-scan-results']),
    makeSourceSpec(env, 'build_verify', 'build-verify.yml', [
      'viewer-dist',
      'viewer-dist-SHA256SUMS',
      'build-verify-evidence',
    ]),
    makeSourceSpec(env, 'browser_regression', 'browser-regression.yml', [
      'browser-regression-dist-hash',
    ]),
    makeSourceSpec(env, 'windows', 'package-windows.yml', [
      'viara-desktop-windows-installer',
      'installer-SHA256SUMS',
      'windows-package-evidence',
    ]),
    makeSourceSpec(env, 'linux', 'package-linux.yml', [
      'viara-desktop-linux-appimage',
      'appimage-SHA256SUMS',
      'linux-package-evidence',
    ]),
  ];
  const sources = {};
  for (const spec of sourceSpecs) {
    sources[spec.key] = await verifyProducer(
      apiBase,
      token,
      repository,
      repositoryInfo.id,
      expectedCommit,
      spec,
      outputRoot,
    );
  }

  const buildFilesDir = sources.build_verify.extracted['viewer-dist'];
  const viewerSums = checksumArtifactContents(
    sources.build_verify.extracted['viewer-dist-SHA256SUMS'],
    'dist-SHA256SUMS.txt',
  );
  const viewerFiles = verifySha256Manifest(buildFilesDir, viewerSums.content);
  const windowsFilesDir = sources.windows.extracted['viara-desktop-windows-installer'];
  const windowsSums = checksumArtifactContents(
    sources.windows.extracted['installer-SHA256SUMS'],
    'installer-SHA256SUMS.txt',
  );
  const windowsFiles = verifySha256Manifest(windowsFilesDir, windowsSums.content);
  if (windowsFiles.filter((file) => file.path.toLowerCase().endsWith('-setup.exe')).length !== 1) {
    fail('Windows artifact must contain exactly one NSIS setup executable.');
  }
  const linuxFilesDir = sources.linux.extracted['viara-desktop-linux-appimage'];
  const linuxSums = checksumArtifactContents(
    sources.linux.extracted['appimage-SHA256SUMS'],
    'appimage-SHA256SUMS.txt',
  );
  const linuxFiles = verifySha256Manifest(linuxFilesDir, linuxSums.content);
  if (linuxFiles.filter((file) => file.path.toLowerCase().endsWith('.appimage')).length !== 1) {
    fail('Linux artifact must contain exactly one AppImage.');
  }

  const buildEvidence = evidenceForArtifact(
    sources.build_verify.extracted['build-verify-evidence'],
    expectedCommit,
    sources.build_verify.producer.runId,
    '.github/workflows/build-verify.yml',
  );
  if (
    buildEvidence.conclusion !== 'success' ||
    buildEvidence.checks?.productionBuildAndMount !== 'success' ||
    buildEvidence.checks?.cleanCheckoutAndNegativeControl !== 'success' ||
    buildEvidence.checks?.distributionChecksumManifest !== 'present'
  ) {
    fail('build verification evidence does not record successful build, mount, regression, and checksum generation.');
  }
  const ciScanPath = findOneFile(
    sources.ci.extracted['osv-scan-results'],
    'osv-scan-results.json',
  );
  const ciScan = JSON.parse(readFileSync(ciScanPath, 'utf8'));
  const scanScopes = new Map((ciScan.scopes ?? []).map((scope) => [scope.name, scope]));
  if (
    !scanScopes.has('viewer') ||
    !scanScopes.has('desktop') ||
    ![...scanScopes.values()].every((scope) =>
      Number.isSafeInteger(Number(scope.packagesQueried)) &&
      Number(scope.packagesQueried) > 0 &&
      Number.isSafeInteger(Number(scope.totalVulnHits))
    )
  ) {
    fail('CI dependency-scan evidence is missing complete viewer and desktop OSV results.');
  }
  const browserHashPath = findOneFile(
    sources.browser_regression.extracted['browser-regression-dist-hash'],
    'dist-hash.txt',
  );
  const browserHashText = readFileSync(browserHashPath, 'utf8');
  const browserShaLines = browserHashText.split(/\r?\n/).filter((line) => /^[0-9a-f]{64}\s+/i.test(line));
  if (browserShaLines.length === 0) fail('browser regression artifact does not contain a SHA-256 bundle hash.');
  const windowsEvidence = evidenceForArtifact(
    sources.windows.extracted['windows-package-evidence'],
    expectedCommit,
    sources.windows.producer.runId,
    '.github/workflows/package-windows.yml',
  );
  if (
    windowsEvidence.installer?.generated !== true ||
    windowsEvidence.installer?.cleanHostedRunnerInstall !== 'passed' ||
    windowsEvidence.installer?.installedEmbeddedViewerMatchesQualifiedDistribution !== 'passed' ||
    windowsEvidence.installer?.electronRuntimeLicenses !== 'present' ||
    windowsEvidence.installer?.firstLaunchViewerMount !== 'passed' ||
    windowsEvidence.installer?.ipcAbuseProbes !== 'passed' ||
    windowsEvidence.installer?.navigationPolicyProbes !== 'passed'
  ) {
    fail('Windows package evidence does not record successful clean install, embedded viewer identity, first launch, and security probes.');
  }
  const linuxEvidence = evidenceForArtifact(
    sources.linux.extracted['linux-package-evidence'],
    expectedCommit,
    sources.linux.producer.runId,
    '.github/workflows/package-linux.yml',
  );
  if (
    linuxEvidence.appImage?.generated !== true ||
    linuxEvidence.appImage?.embeddedViewerMatchesQualifiedDistribution !== 'success' ||
    linuxEvidence.appImage?.electronRuntimeLicenses !== 'present' ||
    linuxEvidence.appImage?.extractAndRunSmoke !== 'success'
  ) {
    fail('Linux package evidence does not record AppImage generation, embedded viewer identity, and extract-and-run smoke success.');
  }

  const finalRoot = path.join(outputRoot, 'verified-candidate');
  mkdirSync(finalRoot, { recursive: true });
  copyArtifactTree(buildFilesDir, path.join(finalRoot, 'viewer-dist'));
  copyArtifactTree(windowsFilesDir, path.join(finalRoot, 'windows'));
  copyArtifactTree(linuxFilesDir, path.join(finalRoot, 'linux'));
  const checksumDir = path.join(finalRoot, 'checksums');
  mkdirSync(checksumDir, { recursive: true });
  for (const [source, basename] of [
    [viewerSums, 'viewer-dist-SHA256SUMS.txt'],
    [windowsSums, 'windows-installer-SHA256SUMS.txt'],
    [linuxSums, 'linux-appimage-SHA256SUMS.txt'],
  ]) {
    writeFileSync(path.join(checksumDir, basename), source.content, 'utf8');
  }
  const evidenceDir = path.join(finalRoot, 'verification-evidence');
  mkdirSync(evidenceDir, { recursive: true });
  for (const [evidence, basename] of [
    [buildEvidence, 'build-verify-evidence.json'],
    [windowsEvidence, 'windows-package-evidence.json'],
    [linuxEvidence, 'linux-package-evidence.json'],
  ]) {
    writeFileSync(path.join(evidenceDir, basename), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  }
  copyFileSync(ciScanPath, path.join(evidenceDir, 'ci-osv-scan-results.json'));
  copyFileSync(browserHashPath, path.join(evidenceDir, 'browser-regression-dist-hash.txt'));

  const manifest = {
    product: 'VIARA Imaging Workstation',
    version: '0.2.1',
    qualificationStatus: 'BLOCKED: provenance verified; full native qualification is incomplete',
    releaseDecision: 'ENGINEERING_PROTOTYPE_ONLY',
    clinicalDiagnosticProductionUse: 'NOT AUTHORIZED',
    published: false,
    releaseReady: false,
    releaseBlockers: [
      'Full Windows native qualification is incomplete; the package workflow reports partial qualification only.',
      'Full Linux desktop qualification is incomplete; the package workflow reports headless smoke verification only.',
      'Mandatory final regression/security evidence and documentation/checksum reconciliation are not established by provenance assembly.',
      'Publication requires explicit user authorization.',
    ],
    nativeQualification: {
      windows: windowsEvidence.nativeQualification?.status ?? 'not-recorded',
      linux: linuxEvidence.nativeQualification?.status ?? 'not-recorded',
    },
    sourceCommit: expectedCommit,
    sourceRef: env.GITHUB_REF,
    provenanceAssembly: {
      workflow: 'Release provenance',
      runId: Number(env.GITHUB_RUN_ID),
      runNumber: Number(env.GITHUB_RUN_NUMBER),
      repository,
    },
    integrity: {
      artifactArchiveSha256Verified: true,
      innerSha256ManifestsVerified: true,
      note: 'Checksum integrity verifies downloaded bytes; it is distinct from producer workflow/source provenance.',
    },
    buildProvenance: Object.fromEntries(
      Object.entries(sources).map(([key, source]) => [
        key,
        {
          producer: source.producer,
          artifacts: Object.values(source.artifacts),
        },
      ]),
    ),
    verificationEvidence: {
      ci: {
        producer: sources.ci.producer,
        osvScan: {
          generated: ciScan.generated,
          scopes: [...scanScopes.values()].map(({ name, packagesQueried, totalVulnHits }) => ({
            name,
            packagesQueried,
            totalVulnHits,
          })),
        },
      },
      buildVerify: buildEvidence,
      browserRegression: {
        producer: sources.browser_regression.producer,
        sha256BundleHashes: browserShaLines.length,
      },
      windowsPackage: windowsEvidence,
      linuxPackage: linuxEvidence,
    },
    artifacts: {
      viewerDistribution: { files: viewerFiles },
      windowsInstaller: { files: windowsFiles },
      linuxAppImage: { files: linuxFiles },
      checksumFiles: [viewerSums, windowsSums, linuxSums].map(({ path: filePath, sha256, bytes }) => ({
        path: filePath,
        sha256,
        bytes,
      })),
    },
    generatedAt: new Date().toISOString(),
  };
  writeFileSync(
    path.join(finalRoot, 'RELEASE-PROVENANCE.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  const finalChecksums = createFinalChecksums(finalRoot);
  return { manifest, finalRoot, finalChecksums };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  verifyReleaseProvenance().then(({ manifest, finalRoot, finalChecksums }) => {
    console.log(`Verified candidate ${manifest.sourceCommit}`);
    console.log(`Viewer files: ${manifest.artifacts.viewerDistribution.files.length}`);
    console.log(`Windows files: ${manifest.artifacts.windowsInstaller.files.length}`);
    console.log(`Linux files: ${manifest.artifacts.linuxAppImage.files.length}`);
    console.log(`Final package: ${finalRoot}`);
    console.log(`Final checksum entries: ${finalChecksums.length}`);
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
