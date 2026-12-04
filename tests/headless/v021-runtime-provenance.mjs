import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function walkFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  };
  visit(root);
  return files.sort();
}

function manifestFor(root) {
  const entries = walkFiles(root).map((file) => ({
    path: path.relative(root, file).split(path.sep).join('/'),
    size: fs.statSync(file).size,
    sha256: sha256(fs.readFileSync(file)),
  }));
  return {
    entries,
    sha256: sha256(JSON.stringify(entries)),
  };
}

export function captureRuntimeProvenance(root, sourceDist, testedDist, harnessFiles) {
  const git = (args) => execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const gitHead = git(['rev-parse', 'HEAD']);
  const gitStatus = git(['status', '--porcelain', '--untracked-files=all']);
  const gitDiff = execFileSync('git', ['diff', '--binary', 'HEAD', '--', 'apps/viewer'], {
    cwd: root,
    encoding: 'buffer',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const sourceRoots = [
    path.join(root, 'apps/viewer/src'),
  ];
  const sourceFiles = sourceRoots.flatMap((sourceRoot) => walkFiles(sourceRoot));
  sourceFiles.push(
    path.join(root, 'apps/viewer/package.json'),
    path.join(root, 'apps/viewer/package-lock.json'),
  );
  for (const file of harnessFiles) sourceFiles.push(file);
  const uniqueSourceFiles = [...new Set(sourceFiles)].filter(fs.existsSync).sort();
  const sourceEntries = uniqueSourceFiles.map((file) => ({
    path: path.relative(root, file).split(path.sep).join('/'),
    size: fs.statSync(file).size,
    sha256: sha256(fs.readFileSync(file)),
  }));
  const sourceManifestSha256 = sha256(JSON.stringify(sourceEntries));
  const worktreeIdentitySha256 = sha256(Buffer.concat([
    Buffer.from(`${gitHead}\n${gitStatus}\n${sourceManifestSha256}\n`),
    gitDiff,
  ]));
  const distribution = manifestFor(testedDist);
  const sourceDistribution = manifestFor(sourceDist);
  const bundle = distribution.entries.find((entry) =>
    /^assets\/index-[^/]+\.js$/.test(entry.path),
  );
  if (!bundle) throw new Error(`No hashed viewer bundle found in ${testedDist}`);

  return {
    sourceRevision: gitHead,
    dirtyWorktree: Boolean(gitStatus),
    dirtyWorktreeIdentitySha256: worktreeIdentitySha256,
    viewerSourceManifestSha256: sourceManifestSha256,
    productBundle: {
      filename: path.basename(bundle.path),
      sha256: bundle.sha256,
      size: bundle.size,
    },
    distributionManifestSha256: distribution.sha256,
    distributionManifest: distribution.entries,
    sourceDistributionManifestSha256: sourceDistribution.sha256,
    harnessSourceSha256: Object.fromEntries(harnessFiles.map((file) => [
      path.relative(root, file).split(path.sep).join('/'),
      sha256(fs.readFileSync(file)),
    ])),
    actualTestedDistributionPath: path.resolve(testedDist),
  };
}
