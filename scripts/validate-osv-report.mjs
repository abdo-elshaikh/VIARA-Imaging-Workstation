#!/usr/bin/env node
/**
 * validate-osv-report.mjs — Deterministic shared OSV security report validator (F-006).
 *
 * Replaces the broken inline CI check (which read `r.results` instead of
 * `r.scopes` and compared CVSS vector strings against `7.0`).
 *
 * Usage:
 *   node scripts/validate-osv-report.mjs [path/to/osv-scan-results.json]
 *
 * Exit code 0 = schema valid, scanner completed for all required scopes,
 *               totals/severities consistent, and 0 unpermitted HIGH/CRITICAL/UNKNOWN hits.
 * Exit code 1 = any schema error, missing scope, scanner error, empty inventory,
 *               inconsistent counts, malformed severity/CVSS, or rejected finding.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const VALID_BANDS = new Set(['CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'UNKNOWN']);

const AV_WEIGHTS = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC_WEIGHTS = { L: 0.77, H: 0.44 };
const UI_WEIGHTS = { N: 0.85, R: 0.62 };
const CIA_WEIGHTS = { H: 0.56, L: 0.22, N: 0.0 };
const PR_WEIGHTS_U = { N: 0.85, L: 0.62, H: 0.27 };
const PR_WEIGHTS_C = { N: 0.85, L: 0.68, H: 0.5 };

function cvssRoundUp(value) {
  const intInput = Math.round(value * 100000);
  if (intInput % 10000 === 0) return intInput / 100000;
  return (Math.floor(intInput / 10000) + 1) / 10;
}

/**
 * Compute official CVSS v3.0 / v3.1 base score from a vector string.
 * Returns `{ ok: true, score, version }` or `{ ok: false, error }`.
 */
export function computeCvss3BaseScore(vector) {
  if (typeof vector !== 'string' || !vector.trim()) {
    return { ok: false, error: 'CVSS vector must be a non-empty string' };
  }
  const parts = vector.trim().split('/');
  const prefix = parts[0];
  if (prefix !== 'CVSS:3.0' && prefix !== 'CVSS:3.1') {
    return { ok: false, error: `Unsupported CVSS vector prefix "${prefix}"` };
  }
  const metrics = {};
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i];
    const eq = seg.indexOf(':');
    if (eq <= 0) return { ok: false, error: `Malformed CVSS segment "${seg}"` };
    const k = seg.slice(0, eq);
    const v = seg.slice(eq + 1);
    if (Object.prototype.hasOwnProperty.call(metrics, k)) {
      return { ok: false, error: `Duplicate CVSS metric "${k}"` };
    }
    metrics[k] = v;
  }
  const av = AV_WEIGHTS[metrics.AV];
  const ac = AC_WEIGHTS[metrics.AC];
  const s = metrics.S;
  const pr = s === 'U' ? PR_WEIGHTS_U[metrics.PR] : s === 'C' ? PR_WEIGHTS_C[metrics.PR] : undefined;
  const ui = UI_WEIGHTS[metrics.UI];
  const c = CIA_WEIGHTS[metrics.C];
  const i = CIA_WEIGHTS[metrics.I];
  const a = CIA_WEIGHTS[metrics.A];

  if (
    av === undefined ||
    ac === undefined ||
    (s !== 'U' && s !== 'C') ||
    pr === undefined ||
    ui === undefined ||
    c === undefined ||
    i === undefined ||
    a === undefined
  ) {
    return { ok: false, error: `Incomplete or invalid CVSS v3 base metrics in "${vector}"` };
  }

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact =
    s === 'U'
      ? 6.42 * iss
      : 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15);
  const exploitability = 8.22 * av * ac * pr * ui;
  if (impact <= 0) return { ok: true, score: 0.0, version: prefix };
  const raw = s === 'U' ? Math.min(impact + exploitability, 10) : Math.min(1.08 * (impact + exploitability), 10);
  return { ok: true, score: cvssRoundUp(raw), version: prefix };
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validate an OSV scan report object against VIARA's security gate rules.
 */
export function validateOsvReport(
  report,
  {
    requiredScopes = ['viewer', 'desktop'],
    allowedIds = [],
    cvssThreshold = 7.0,
  } = {},
) {
  const errors = [];
  const rejectedFindings = [];
  const permittedFindings = [];
  const allowedSet = new Set(allowedIds);

  if (!isPlainObject(report)) {
    return {
      ok: false,
      errors: ['OSV report must be a JSON object.'],
      rejectedFindings,
      permittedFindings,
      summary: { totalScopes: 0, totalPackagesQueried: 0, totalVulnHits: 0 },
    };
  }
  if (typeof report.generated !== 'string' || !report.generated.trim()) {
    errors.push('OSV report is missing non-empty "generated" timestamp.');
  }
  if (!Array.isArray(report.scopes)) {
    return {
      ok: false,
      errors: [...errors, 'OSV report is missing "scopes" array.'],
      rejectedFindings,
      permittedFindings,
      summary: { totalScopes: 0, totalPackagesQueried: 0, totalVulnHits: 0 },
    };
  }

  const seenScopes = new Set();
  let totalPackagesQueried = 0;
  let totalVulnHits = 0;

  for (let idx = 0; idx < report.scopes.length; idx++) {
    const scope = report.scopes[idx];
    if (!isPlainObject(scope)) {
      errors.push(`scopes[${idx}] must be an object.`);
      continue;
    }
    const scopeName = typeof scope.name === 'string' && scope.name.trim() ? scope.name.trim() : `index-${idx}`;
    if (typeof scope.name !== 'string' || !scope.name.trim()) {
      errors.push(`scopes[${idx}] is missing a valid "name".`);
    } else if (seenScopes.has(scope.name)) {
      errors.push(`Duplicate scope "${scope.name}" in OSV report.`);
    } else {
      seenScopes.add(scope.name);
    }

    if (scope.error !== undefined && scope.error !== null && String(scope.error).trim() !== '') {
      errors.push(`Scope "${scopeName}" failed to scan: ${String(scope.error)}`);
      continue;
    }

    if (!Number.isSafeInteger(scope.packagesQueried) || scope.packagesQueried <= 0) {
      errors.push(`Scope "${scopeName}" has invalid or empty packagesQueried (${String(scope.packagesQueried)}).`);
    } else {
      totalPackagesQueried += scope.packagesQueried;
    }

    if (
      !Number.isSafeInteger(scope.packagesWithVulns) ||
      scope.packagesWithVulns < 0 ||
      (Number.isSafeInteger(scope.packagesQueried) && scope.packagesWithVulns > scope.packagesQueried)
    ) {
      errors.push(`Scope "${scopeName}" has invalid packagesWithVulns (${String(scope.packagesWithVulns)}).`);
    }

    if (!Number.isSafeInteger(scope.totalVulnHits) || scope.totalVulnHits < 0) {
      errors.push(`Scope "${scopeName}" has invalid totalVulnHits (${String(scope.totalVulnHits)}).`);
    } else {
      totalVulnHits += scope.totalVulnHits;
    }

    if (!Array.isArray(scope.findings)) {
      errors.push(`Scope "${scopeName}" is missing "findings" array.`);
      continue;
    }
    if (Number.isSafeInteger(scope.totalVulnHits) && scope.findings.length !== scope.totalVulnHits) {
      errors.push(
        `Scope "${scopeName}" totalVulnHits (${scope.totalVulnHits}) does not match findings.length (${scope.findings.length}).`,
      );
    }
    if (!isPlainObject(scope.bySeverity)) {
      errors.push(`Scope "${scopeName}" is missing "bySeverity" object.`);
    }

    const recomputedBands = {};
    const affectedPackages = new Set();
    for (let fIdx = 0; fIdx < scope.findings.length; fIdx++) {
      const f = scope.findings[fIdx];
      if (!isPlainObject(f)) {
        errors.push(`Scope "${scopeName}" findings[${fIdx}] is not an object.`);
        continue;
      }
      if (typeof f.id !== 'string' || !f.id.trim()) {
        errors.push(`Scope "${scopeName}" findings[${fIdx}] is missing "id".`);
      }
      if (typeof f.package !== 'string' || !f.package.trim()) {
        errors.push(`Scope "${scopeName}" findings[${fIdx}] is missing "package".`);
      }
      if (typeof f.version !== 'string' || !f.version.trim()) {
        errors.push(`Scope "${scopeName}" findings[${fIdx}] is missing "version".`);
      }
      if (f.package && f.version) affectedPackages.add(`${f.package}@${f.version}`);

      if (!isPlainObject(f.severity) || typeof f.severity.band !== 'string') {
        errors.push(`Scope "${scopeName}" finding ${String(f.id ?? fIdx)} has invalid severity metadata.`);
        continue;
      }
      const band = f.severity.band.toUpperCase();
      if (!VALID_BANDS.has(band)) {
        errors.push(`Scope "${scopeName}" finding ${String(f.id ?? fIdx)} has unknown severity band "${f.severity.band}".`);
        continue;
      }
      recomputedBands[band] = (recomputedBands[band] ?? 0) + 1;

      let cvssScore = null;
      if (f.severity.cvssVector !== undefined && f.severity.cvssVector !== null) {
        if (typeof f.severity.cvssVector !== 'string') {
          errors.push(`Scope "${scopeName}" finding ${f.id} has non-string cvssVector.`);
          continue;
        }
        const vec = f.severity.cvssVector.trim();
        if (vec.startsWith('CVSS:3.0/') || vec.startsWith('CVSS:3.1/')) {
          const parsedCvss = computeCvss3BaseScore(vec);
          if (!parsedCvss.ok) {
            errors.push(`Scope "${scopeName}" finding ${f.id} has malformed CVSS vector: ${parsedCvss.error}`);
            continue;
          }
          cvssScore = parsedCvss.score;
        } else if (!vec.startsWith('CVSS:4.0/')) {
          errors.push(`Scope "${scopeName}" finding ${f.id} has unsupported CVSS vector "${vec}".`);
          continue;
        }
      }

      if (typeof f.severity.numericScore === 'number' && !Number.isFinite(f.severity.numericScore)) {
        errors.push(`Scope "${scopeName}" finding ${f.id} has non-finite numericScore.`);
        continue;
      }
      const effectiveNumeric = cvssScore ?? (typeof f.severity.numericScore === 'number' ? f.severity.numericScore : null);

      const isPermitted = allowedSet.has(f.id);
      const isHighOrCritical =
        band === 'CRITICAL' ||
        band === 'HIGH' ||
        (effectiveNumeric !== null && effectiveNumeric >= cvssThreshold);
      const isUnknownUntriaged = band === 'UNKNOWN' && !isPermitted;

      if ((isHighOrCritical && !isPermitted) || isUnknownUntriaged) {
        rejectedFindings.push({
          scope: scopeName,
          id: f.id,
          package: f.package,
          version: f.version,
          band,
          cvssScore: effectiveNumeric,
          reason: isUnknownUntriaged
            ? 'UNKNOWN severity requires explicit triage'
            : `Severity ${band}${effectiveNumeric !== null ? ` (CVSS ${effectiveNumeric.toFixed(1)})` : ''} meets/exceeds threshold`,
        });
      } else {
        permittedFindings.push({
          scope: scopeName,
          id: f.id,
          package: f.package,
          version: f.version,
          band,
          cvssScore: effectiveNumeric,
          triaged: isPermitted,
        });
      }
    }

    if (Number.isSafeInteger(scope.packagesWithVulns) && scope.packagesWithVulns > 0 && affectedPackages.size === 0) {
      errors.push(`Scope "${scopeName}" reports packagesWithVulns=${scope.packagesWithVulns} but findings list 0 packages.`);
    }

    if (isPlainObject(scope.bySeverity)) {
      let bySevSum = 0;
      for (const [bandKey, count] of Object.entries(scope.bySeverity)) {
        if (!VALID_BANDS.has(bandKey) || !Number.isSafeInteger(count) || count < 0) {
          errors.push(`Scope "${scopeName}" bySeverity has invalid entry "${bandKey}": ${String(count)}.`);
          continue;
        }
        bySevSum += count;
        if ((recomputedBands[bandKey] ?? 0) !== count) {
          errors.push(
            `Scope "${scopeName}" bySeverity["${bandKey}"]=${count} does not match findings count ${recomputedBands[bandKey] ?? 0}.`,
          );
        }
      }
      for (const [bandKey, count] of Object.entries(recomputedBands)) {
        if ((scope.bySeverity[bandKey] ?? 0) !== count) {
          errors.push(
            `Scope "${scopeName}" findings contain ${count} ${bandKey} hit(s) missing from bySeverity.`,
          );
        }
      }
      if (Number.isSafeInteger(scope.totalVulnHits) && bySevSum !== scope.totalVulnHits) {
        errors.push(
          `Scope "${scopeName}" bySeverity sum (${bySevSum}) does not match totalVulnHits (${scope.totalVulnHits}).`,
        );
      }
    }
  }

  for (const reqScope of requiredScopes) {
    if (!seenScopes.has(reqScope)) {
      errors.push(`Required OSV scan scope "${reqScope}" is missing.`);
    }
  }

  for (const rf of rejectedFindings) {
    errors.push(
      `Rejected vulnerability [${rf.scope}] ${rf.package}@${rf.version} ${rf.id}: ${rf.reason}.`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    rejectedFindings,
    permittedFindings,
    summary: {
      totalScopes: seenScopes.size,
      totalPackagesQueried,
      totalVulnHits,
    },
  };
}

function main() {
  const args = process.argv.slice(2);
  let reportPath = path.resolve(process.cwd(), 'audit/remediation/osv-scan-results.json');
  const allowedIds = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--allow' && args[i + 1]) {
      allowedIds.push(args[++i]);
    } else if (!args[i].startsWith('-')) {
      reportPath = path.resolve(process.cwd(), args[i]);
    }
  }

  if (!fs.existsSync(reportPath)) {
    console.error(`OSV_GATE FAIL: report file does not exist at ${reportPath}`);
    process.exit(1);
  }

  let parsed;
  try {
    const raw = fs.readFileSync(reportPath, 'utf8');
    if (!raw.trim()) throw new Error('empty file');
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error(`OSV_GATE FAIL: malformed JSON in ${reportPath}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const res = validateOsvReport(parsed, { allowedIds });
  console.log(
    `OSV_GATE: scopes=${res.summary.totalScopes} packagesQueried=${res.summary.totalPackagesQueried} totalVulnHits=${res.summary.totalVulnHits} rejected=${res.rejectedFindings.length}`,
  );
  if (!res.ok) {
    for (const e of res.errors) console.error(`  FAIL: ${e}`);
    process.exit(1);
  }
  console.log('OSV_GATE PASS');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
