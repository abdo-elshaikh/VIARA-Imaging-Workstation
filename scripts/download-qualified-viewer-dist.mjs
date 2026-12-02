#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  downloadAndExtractArtifact,
  findOneFile,
  githubJson,
  listRegularFiles,
  listRunArtifacts,
  selectUniqueArtifact,
  validateCandidateIdentity,
  validateProducerRun,
  verifySha256Manifest,
} from './verify-release-provenance.mjs';

function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) throw new Error(`Missing required environment input ${name}.`);
  return value.trim();
}

function requireArtifactId(actualId, inputName, artifactName) {
  const expected = Number(required(inputName));
  if (!Number.isSafeInteger(expected) || expected <= 0 || expected !== actualId) {
    throw new Error(`The supplied ${inputName} does not identify the selected ${artifactName} artifact.`);
  }
}

const expectedCommit = required('EXPECTED_COMMIT').toLowerCase();
validateCandidateIdentity(expectedCommit, required('GITHUB_SHA'));
const repository = required('GITHUB_REPOSITORY');
const token = required('GH_TOKEN');
const runId = required('VIEWER_BUILD_RUN_ID');
const headSha = required('VIEWER_BUILD_HEAD_SHA');
const apiBase = process.env.GITHUB_API_URL ?? 'https://api.github.com';
const workflowFile = 'build-verify.yml';
const workflowPath = `.github/workflows/${workflowFile}`;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'viara-qualified-viewer-'));

try {
  const repositoryInfo = await githubJson(apiBase, token, `/repos/${repository}`);
  if (repositoryInfo.full_name.toLowerCase() !== repository.toLowerCase()) {
    throw new Error('The GitHub repository identity does not match the current repository.');
  }
  const workflow = await githubJson(
    apiBase,
    token,
    `/repos/${repository}/actions/workflows/${workflowFile}`,
  );
  if (workflow.path !== workflowPath) {
    throw new Error(`Expected producer workflow ${workflowPath}, received ${workflow.path}.`);
  }
  const run = await githubJson(apiBase, token, `/repos/${repository}/actions/runs/${runId}`);
  validateProducerRun(run, {
    runId,
    repository,
    workflowId: workflow.id,
    workflowPath,
    expectedCommit,
    expectedHeadSha: headSha,
  });
  const artifacts = await listRunArtifacts(apiBase, token, repository, runId);
  const distArtifact = selectUniqueArtifact(artifacts, {
    name: 'viewer-dist',
    runId,
    repositoryId: repositoryInfo.id,
    expectedCommit,
  });
  const sumsArtifact = selectUniqueArtifact(artifacts, {
    name: 'viewer-dist-SHA256SUMS',
    runId,
    repositoryId: repositoryInfo.id,
    expectedCommit,
  });
  requireArtifactId(distArtifact.artifactId, 'VIEWER_DIST_ARTIFACT_ID', 'viewer-dist');
  requireArtifactId(
    sumsArtifact.artifactId,
    'VIEWER_CHECKSUMS_ARTIFACT_ID',
    'viewer-dist-SHA256SUMS',
  );

  const distArchive = await downloadAndExtractArtifact(
    apiBase,
    token,
    repository,
    distArtifact,
    path.join(tempRoot, 'source'),
  );
  const sumsArchive = await downloadAndExtractArtifact(
    apiBase,
    token,
    repository,
    sumsArtifact,
    path.join(tempRoot, 'checksums'),
  );
  const checksumPath = findOneFile(sumsArchive.directory, 'dist-SHA256SUMS.txt');
  const verified = verifySha256Manifest(
    distArchive.directory,
    readFileSync(checksumPath, 'utf8'),
  );
  const destination = path.resolve(required('VIEWER_DIST_DESTINATION'));
  if (existsSync(destination) && readdirSync(destination).length > 0) {
    throw new Error(`Refusing to overwrite an existing viewer distribution at ${destination}.`);
  }
  mkdirSync(destination, { recursive: true });
  for (const filePath of listRegularFiles(distArchive.directory)) {
    const target = path.join(destination, path.relative(distArchive.directory, filePath));
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(filePath, target);
  }
  console.log(
    `Qualified viewer distribution ${expectedCommit}: ${verified.length} SHA-256 verified files from artifact ${distArtifact.artifactId}.`,
  );
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
