#!/usr/bin/env node
/**
 * osv-scan.mjs — Wave 3 A6-06: real vulnerability scan via the OSV API.
 *
 * npm audit is blocked in this VM by the egress proxy (403
 * policy_denied on registry.npmjs.org), and `npm audit --offline`
 * prints "found 0 vulnerabilities" with NO advisory data — that is
 * the absence of data, not a clean bill. This script queries the
 * OSV advisory database (https://api.osv.dev, reachable through the
 * allowed network — verified 2026-12-01: a known-vulnerable
 * lodash@4.17.20 returns GHSA-29mw-wpgm-hmr9, while
 * dicom-parser@1.8.21 returns no vulns) for every package@version
 * in the viewer and desktop lockfiles.
 *
 * Method:
 *  - read packages from apps/viewer/package-lock.json and
 *    apps/desktop/package-lock.json (lockfileVersion 3 `packages`
 *    map; the "" root entry is skipped; node_modules paths are
 *    de-duplicated by name@version),
 *  - POST /v1/querybatch (max 1000 queries per request; each
 *    lockfile is one batch),
 *  - record every returned vulnerability with its OSV/GHSA id,
 *    summary, CVSS severity where present, and the fixed version
 *    from the affected ranges.
 *
 * A package with no returned vulns is "no KNOWN vulnerability in
 * OSV for this exact version" — recorded as such, never as "secure".
 * The scan covers the exact locked versions that ship; it does not
 * cover unpinned/transitive-of-transitive drift (there is none: the
 * lockfiles pin everything).
 *
 * Usage: node audit/remediation/osv-scan.mjs
 * Output: audit/remediation/osv-scan-results.json (+ console summary)
 * Exit code 0 = scan completed (even with vulns found — the RESULT
 * is the deliverable; findings are triaged in the wave report).
 * Exit code 1 = the scan itself could not complete (network/API).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(__dirname, 'osv-scan-results.json');
const OSV_BATCH = 'https://api.osv.dev/v1/querybatch';

const SCOPES = [
  { name: 'viewer', lockfile: path.join(ROOT, 'apps/viewer/package-lock.json') },
  { name: 'desktop', lockfile: path.join(ROOT, 'apps/desktop/package-lock.json') },
];

function displayLockfilePath(lockPath) {
  return path.relative(ROOT, lockPath).replace(/\\/g, '/');
}

function packagesFromLock(lockPath) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
  const map = new Map(); // name@version -> { name, version }
  for (const [p, entry] of Object.entries(lock.packages ?? {})) {
    if (!p || !p.startsWith('node_modules/')) continue;
    const name = p.slice('node_modules/'.length).replace(/\/node_modules\//g, '/');
    // Nested paths (node_modules/a/node_modules/b) collapse to the
    // leaf name; the version is what matters for the advisory query.
    const leaf = name.split('/node_modules/').pop();
    const version = entry.version;
    if (!leaf || !version) continue;
    map.set(`${leaf}@${version}`, { name: leaf, version });
  }
  return [...map.values()];
}

function severityOf(vuln) {
  // Full OSV records carry the GitHub severity label in
  // database_specific.severity (CRITICAL/HIGH/MODERATE/LOW); the
  // severity[].score is a CVSS *vector* string, not a number.
  const label = vuln.database_specific?.severity ?? null;
  const cvss = (vuln.severity ?? []).find((s) => s.type === 'CVSS_V3' || s.type === 'CVSS_V4');
  return { band: label ? String(label).toUpperCase() : 'UNKNOWN', cvssVector: cvss?.score ?? null, source: 'osv-database_specific' };
}

function cmpSemver(a, b) {
  const pa = String(a).split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

// The fixed version for the range that actually contains the queried
// version (a vuln can list several major lines, each with its own
// fix — the first `fixed` event in the record is not necessarily
// ours). Falls back to the first fixed event when no range matches.
function fixedVersion(vuln, pkgName, version) {
  let fallback = null;
  for (const aff of vuln.affected ?? []) {
    if (aff.package?.name !== pkgName) continue;
    for (const range of aff.ranges ?? []) {
      let introduced = null;
      for (const ev of range.events ?? []) {
        if (ev.introduced !== undefined) introduced = ev.introduced;
        if (ev.fixed !== undefined) {
          fallback ??= ev.fixed;
          if (introduced !== null && introduced !== '0' && version) {
            if (cmpSemver(version, introduced) >= 0 && cmpSemver(version, ev.fixed) < 0) return ev.fixed;
          } else if (version && cmpSemver(version, ev.fixed) < 0) {
            return ev.fixed;
          }
          introduced = null;
        }
        if (ev.last_affected !== undefined) introduced = null;
      }
    }
  }
  return fallback;
}

async function queryBatch(queries) {
  const res = await fetch(OSV_BATCH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries }),
  });
  if (!res.ok) throw new Error(`OSV querybatch HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.results ?? [];
}

// querybatch returns minimal vuln objects (id + modified only); the
// full record (summary, severity label, affected ranges with the
// fixed version) comes from GET /v1/vulns/{id}.
async function fetchVulnDetail(id) {
  const res = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`OSV vuln ${id} HTTP ${res.status}`);
  return res.json();
}

// Prod vs dev classification from the lockfile: BFS over the
// lockfile v3 `packages` dependency graph from the root entry's
// `dependencies` (prod) vs `devDependencies` (dev). Nested
// node_modules paths resolve leaf-first, then top-level.
function classifyPackages(lockPath) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
  const pkgs = lock.packages ?? {};
  const root = pkgs[''] ?? {};
  const resolve = (fromPath, depName) => {
    const nested = fromPath ? `${fromPath}/node_modules/${depName}` : `node_modules/${depName}`;
    if (pkgs[nested]) return nested;
    const top = `node_modules/${depName}`;
    if (pkgs[top]) return top;
    return null;
  };
  const closure = (seeds) => {
    const seenPaths = new Set();
    const seenNames = new Set();
    const queue = seeds.map((name) => ({ path: '', name }));
    while (queue.length) {
      const { path: fromPath, name } = queue.shift();
      const p = resolve(fromPath, name);
      if (!p || seenPaths.has(p)) continue;
      seenPaths.add(p);
      const leaf = p.split('node_modules/').pop();
      seenNames.add(leaf);
      const entry = pkgs[p] ?? {};
      for (const dep of Object.keys(entry.dependencies ?? {})) queue.push({ path: p, name: dep });
      for (const dep of Object.keys(entry.optionalDependencies ?? {})) queue.push({ path: p, name: dep });
    }
    return seenNames;
  };
  const prod = closure(Object.keys(root.dependencies ?? {}));
  const dev = closure(Object.keys(root.devDependencies ?? {}));
  return (name) => (prod.has(name) ? 'prod' : dev.has(name) ? 'dev-only' : 'unresolved');
}

const report = {
  generated: new Date().toISOString(),
  method: 'OSV API v1 querybatch (https://api.osv.dev/v1/querybatch), one batch per lockfile; exact locked name@version from package-lock.json',
  npmAuditBlocked: 'npm audit blocked in this VM: 403 policy_denied on registry.npmjs.org (viewer --omit=dev, full, desktop); npm audit --offline prints "found 0 vulnerabilities" with no advisory data — NOT used as evidence',
  scopes: [],
};

let failed = false;
for (const scope of SCOPES) {
  const pkgs = packagesFromLock(scope.lockfile);
  const queries = pkgs.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version }));
  console.log(`[${scope.name}] ${pkgs.length} unique name@version, ${queries.length} queries...`);
  let results;
  try {
    results = await queryBatch(queries);
  } catch (err) {
    console.error(`[${scope.name}] SCAN FAILED: ${err.message}`);
    failed = true;
    report.scopes.push({ name: scope.name, lockfile: displayLockfilePath(scope.lockfile), packagesQueried: pkgs.length, error: String(err) });
    continue;
  }
  const findings = [];
  let withVulns = 0;
  const detailCache = new Map();
  async function detail(id) {
    if (!detailCache.has(id)) detailCache.set(id, await fetchVulnDetail(id));
    return detailCache.get(id);
  }
  const classify = classifyPackages(scope.lockfile);
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const vulns = r?.vulns ?? [];
    if (vulns.length === 0) continue;
    withVulns += 1;
    for (const v of vulns) {
      const full = await detail(v.id);
      const sev = severityOf(full);
      findings.push({
        package: pkgs[i].name,
        version: pkgs[i].version,
        scope: classify(pkgs[i].name),
        id: full.id,
        summary: full.summary ?? '',
        severity: sev,
        fixedVersion: fixedVersion(full, pkgs[i].name, pkgs[i].version),
        aliases: full.aliases ?? [],
      });
    }
  }
  const bySeverity = {};
  for (const f of findings) bySeverity[f.severity.band] = (bySeverity[f.severity.band] ?? 0) + 1;
  console.log(`[${scope.name}] ${withVulns}/${pkgs.length} packages with known vulns; ${findings.length} total vuln hits: ${JSON.stringify(bySeverity)}`);
  for (const f of findings) {
    console.log(`  ${f.severity.band} [${f.scope}] ${f.package}@${f.version} ${f.id} — ${f.summary} (fixed: ${f.fixedVersion ?? 'none listed'})`);
  }
  report.scopes.push({
    name: scope.name,
    lockfile: displayLockfilePath(scope.lockfile),
    packagesQueried: pkgs.length,
    packagesWithVulns: withVulns,
    totalVulnHits: findings.length,
    bySeverity,
    findings,
  });
}

fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(`results: ${OUT}`);
if (failed) {
  console.error('OSV_SCAN_RESULT FAIL — at least one scope could not be scanned');
  process.exitCode = 1;
} else {
  const total = report.scopes.reduce((n, s) => n + (s.totalVulnHits ?? 0), 0);
  console.log(`OSV_SCAN_RESULT COMPLETE — ${total} total vuln hits across ${report.scopes.length} scopes`);
}
