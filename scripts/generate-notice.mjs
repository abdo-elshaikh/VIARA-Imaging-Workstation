#!/usr/bin/env node
/**
 * generate-notice.mjs — Wave 4 A6-10: consolidated NOTICE for the
 * viewer JS dependencies, generated at build time from the actual
 * dependency list.
 *
 * Method:
 *  - read the production closure from apps/viewer/package-lock.json
 *    (lockfileVersion 3 `packages` map; an entry is production when
 *    its `dev` flag is absent — the same classification doc 32 used
 *    for the SBOM: 101 production of 276 lockfile packages),
 *  - licence per package from the INSTALLED package.json `license`
 *    field (string, { type }, or `licenses` array), never from the
 *    lockfile (which carries no licence field),
 *  - override: rechoir@0.6.2 has no licence field anywhere, but its
 *    installed LICENSE file is MIT text ("Copyright (c) 2015 Tyler
 *    Kellen") — recorded as MIT with the source noted (A6-09).
 *    node_modules is never edited; the override lives here, in code.
 *
 * Output: apps/viewer/dist/NOTICE — one section per licence, each
 * listing the packages under it (name@version, sorted), plus a
 * header stating the method and the counts. Full licence texts are
 * NOT inlined (that would be ~100 texts); each package's own LICENSE
 * file ships with the package as published on npm, and this NOTICE
 * records which licence applies to which package.
 *
 * Exit code 1 if any production package has NO licence field AND no
 * readable LICENSE file — a NOTICE that silently omits a package
 * would be worse than a failed build. The rechoir override is the
 * only licence-from-file case today; a new one must be added here
 * deliberately, with a comment, not silently.
 *
 * Runs as `postbuild` (apps/viewer/package.json), so it also runs
 * inside `npm run build:verified` (the mount gate spawns
 * `npm run build`, which triggers postbuild). dist/ is NOT cleaned
 * after postbuild, so the file survives into the shipped dist — and
 * copy-viewer-dist.mjs copies the whole dist/ dir, so the NOTICE
 * rides into the desktop package too (the desktop shell's own deps
 * — Electron et al. — are NOT covered by this file; see the
 * license-compliance register, doc 14 §6).
 *
 * Usage: node scripts/generate-notice.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VIEWER_DIR = path.join(ROOT, 'apps/viewer');
const LOCK_PATH = path.join(VIEWER_DIR, 'package-lock.json');
const OUT = path.join(VIEWER_DIR, 'dist', 'NOTICE');

// Licence determined from the shipped LICENSE file, not from
// metadata (A6-09). Keyed by name@version; add a new entry here
// only after reading the file and recording the copyright line.
const LICENSE_FILE_OVERRIDES = {
  'rechoir@0.6.2': {
    license: 'MIT',
    note: 'no licence field in package.json; MIT text in node_modules/rechoir/LICENSE ("Copyright (c) 2015 Tyler Kellen")',
  },
};

function licenseFromPackageJson(pkgJson) {
  if (typeof pkgJson.license === 'string' && pkgJson.license.trim()) {
    return pkgJson.license.trim();
  }
  if (pkgJson.license && typeof pkgJson.license.type === 'string') {
    return pkgJson.license.type.trim();
  }
  if (Array.isArray(pkgJson.licenses) && pkgJson.licenses.length > 0) {
    const types = pkgJson.licenses
      .map((l) => (typeof l === 'string' ? l : l?.type))
      .filter(Boolean);
    if (types.length > 0) return types.join(' OR ');
  }
  return null;
}

function licenseFileFirstLine(pkgDir) {
  for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE']) {
    const p = path.join(pkgDir, name);
    if (fs.existsSync(p)) {
      const text = fs.readFileSync(p, 'utf-8');
      const first = text.split('\n').find((l) => l.trim()) ?? '';
      return { file: name, firstLine: first.trim(), text };
    }
  }
  return null;
}

const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf-8'));
const viewerPkg = JSON.parse(fs.readFileSync(path.join(VIEWER_DIR, 'package.json'), 'utf-8'));

// Production closure: lockfile entries under node_modules/* without
// the `dev` flag. De-duplicated by leaf name@version (nested
// node_modules paths collapse to the leaf — the version is what the
// licence attaches to).
const seen = new Map(); // name@version -> { name, version, lockPath }
for (const [p, entry] of Object.entries(lock.packages ?? {})) {
  if (!p || !p.startsWith('node_modules/')) continue;
  if (entry.dev === true) continue;
  const leaf = p.slice('node_modules/'.length).split('/node_modules/').pop();
  const version = entry.version;
  if (!leaf || !version) continue;
  const key = `${leaf}@${version}`;
  if (!seen.has(key)) seen.set(key, { name: leaf, version, lockPath: p });
}

const byLicense = new Map(); // licence -> [{ name, version, note }]
const unknown = [];
for (const { name, version, lockPath } of [...seen.values()].sort((a, b) =>
  a.name.localeCompare(b.name),
)) {
  const key = `${name}@${version}`;
  const pkgDir = path.join(VIEWER_DIR, lockPath);
  let license = null;
  let note = null;
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    license = licenseFromPackageJson(JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8')));
  }
  if (!license && LICENSE_FILE_OVERRIDES[key]) {
    license = LICENSE_FILE_OVERRIDES[key].license;
    note = LICENSE_FILE_OVERRIDES[key].note;
  }
  if (!license) {
    const lf = licenseFileFirstLine(pkgDir);
    if (lf) {
      unknown.push({ name, version, reason: `no licence field; LICENSE file present (${lf.file}: "${lf.firstLine}") — add an override in generate-notice.mjs` });
    } else {
      unknown.push({ name, version, reason: 'no licence field and no LICENSE file found' });
    }
    continue;
  }
  if (!byLicense.has(license)) byLicense.set(license, []);
  byLicense.get(license).push({ name, version, note });
}

if (unknown.length > 0) {
  console.error(`generate-notice: ${unknown.length} production package(s) with no determinable licence:`);
  for (const u of unknown) console.error(`  ${u.name}@${u.version} — ${u.reason}`);
  process.exit(1);
}

const total = [...byLicense.values()].reduce((n, list) => n + list.length, 0);
const lines = [];
lines.push('VIARA Imaging Workstation — viewer: third-party notices');
lines.push('=========================================================');
lines.push('');
lines.push(`Viewer ${viewerPkg.name}@${viewerPkg.version}.`);
lines.push(`Generated at build time by scripts/generate-notice.mjs from`);
lines.push(`apps/viewer/package-lock.json (production closure only:`);
lines.push(`${total} packages; devDependencies are not shipped in the`);
lines.push(`viewer bundle and are not listed here). Licences are taken`);
lines.push(`from each installed package's package.json "license" field;`);
lines.push(`where that field is absent, the licence is determined from`);
lines.push(`the package's own LICENSE file and the source is noted`);
lines.push(`below (see rechoir). Full licence texts are not inlined`);
lines.push(`here — each package ships its own LICENSE file as published`);
lines.push(`on npm. No copyleft licence (GPL/LGPL/AGPL/MPL/EPL/CDDL/`);
lines.push(`SSPL) is present in this closure (doc 32).`);
lines.push('');
for (const license of [...byLicense.keys()].sort()) {
  const list = byLicense.get(license);
  lines.push(`${license} (${list.length})`);
  lines.push('-'.repeat(`${license} (${list.length})`.length));
  for (const { name, version, note } of list) {
    lines.push(`  ${name}@${version}${note ? ` — ${note}` : ''}`);
  }
  lines.push('');
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join('\n'));
console.log(
  `generate-notice: wrote ${OUT} — ${total} production packages, ` +
    `${byLicense.size} licences: ` +
    [...byLicense.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([lic, list]) => `${lic} ${list.length}`)
      .join(', '),
);
