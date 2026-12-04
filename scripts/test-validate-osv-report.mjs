import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCvss3BaseScore, validateOsvReport } from './validate-osv-report.mjs';

function cleanReport() {
  return {
    generated: '2026-12-04T21:00:00.000Z',
    method: 'OSV API v1 querybatch',
    scopes: [
      {
        name: 'viewer',
        lockfile: 'apps/viewer/package-lock.json',
        packagesQueried: 261,
        packagesWithVulns: 0,
        totalVulnHits: 0,
        bySeverity: {},
        findings: [],
      },
      {
        name: 'desktop',
        lockfile: 'apps/desktop/package-lock.json',
        packagesQueried: 266,
        packagesWithVulns: 0,
        totalVulnHits: 0,
        bySeverity: {},
        findings: [],
      },
    ],
  };
}

test('CVSS v3.1 base score calculation matches official vector scores', () => {
  const crit = computeCvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H');
  assert.equal(crit.ok, true);
  assert.equal(crit.score, 9.8);

  const high = computeCvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N');
  assert.equal(high.ok, true);
  assert.equal(high.score, 7.5);

  const mod = computeCvss3BaseScore('CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:N');
  assert.equal(mod.ok, true);
  assert.equal(mod.score, 4.2);

  const bad = computeCvss3BaseScore('CVSS:3.1/AV:INVALID');
  assert.equal(bad.ok, false);
});

test('negative 1: rejects a HIGH-severity vulnerability', () => {
  const r = cleanReport();
  r.scopes[0].packagesWithVulns = 1;
  r.scopes[0].totalVulnHits = 1;
  r.scopes[0].bySeverity = { HIGH: 1 };
  r.scopes[0].findings.push({
    package: 'example-pkg',
    version: '1.0.0',
    scope: 'prod',
    id: 'GHSA-high-0001',
    severity: {
      band: 'HIGH',
      cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    },
  });
  const res = validateOsvReport(r);
  assert.equal(res.ok, false);
  assert.equal(res.rejectedFindings.length, 1);
});

test('negative 2: rejects a CRITICAL-severity vulnerability (even if band label were downgraded below CVSS>=7.0)', () => {
  const r = cleanReport();
  r.scopes[1].packagesWithVulns = 1;
  r.scopes[1].totalVulnHits = 1;
  r.scopes[1].bySeverity = { CRITICAL: 1 };
  r.scopes[1].findings.push({
    package: 'electron-dep',
    version: '2.0.0',
    scope: 'dev-only',
    id: 'GHSA-crit-0002',
    severity: {
      band: 'CRITICAL',
      cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    },
  });
  const res = validateOsvReport(r);
  assert.equal(res.ok, false);
  assert.equal(res.rejectedFindings[0].cvssScore, 9.8);
});

test('negative 3: rejects a failed scanner scope (never treated as 0 vulnerabilities)', () => {
  const r = cleanReport();
  r.scopes[0] = {
    name: 'viewer',
    lockfile: 'apps/viewer/package-lock.json',
    packagesQueried: 261,
    error: 'Error: fetch failed (HTTP 503)',
  };
  const res = validateOsvReport(r);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('failed to scan')));
});

test('negative 4: rejects empty or malformed report', () => {
  assert.equal(validateOsvReport(null).ok, false);
  assert.equal(validateOsvReport({}).ok, false);
  assert.equal(validateOsvReport({ generated: '', scopes: [] }).ok, false);
});

test('negative 5: rejects missing required scopes', () => {
  const r = cleanReport();
  r.scopes = [r.scopes[0]]; // missing desktop
  const res = validateOsvReport(r);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('desktop')));
});

test('negative 6: rejects an unexpectedly empty package inventory', () => {
  const r = cleanReport();
  r.scopes[0].packagesQueried = 0;
  const res = validateOsvReport(r);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('packagesQueried')));
});

test('negative 7: rejects inconsistent vulnerability totals and bySeverity mismatch', () => {
  const r = cleanReport();
  r.scopes[0].totalVulnHits = 2; // findings.length is 0
  const res1 = validateOsvReport(r);
  assert.equal(res1.ok, false);

  const r2 = cleanReport();
  r2.scopes[0].packagesWithVulns = 1;
  r2.scopes[0].totalVulnHits = 1;
  r2.scopes[0].bySeverity = { LOW: 0 };
  r2.scopes[0].findings.push({
    package: 'pkg',
    version: '1.0.0',
    id: 'GHSA-low-0001',
    severity: { band: 'LOW', cvssVector: null },
  });
  const res2 = validateOsvReport(r2);
  assert.equal(res2.ok, false);
});

test('negative 8: rejects invalid severity metadata and untriaged UNKNOWN band', () => {
  const rBad = cleanReport();
  rBad.scopes[0].packagesWithVulns = 1;
  rBad.scopes[0].totalVulnHits = 1;
  rBad.scopes[0].bySeverity = { BOGUS: 1 };
  rBad.scopes[0].findings.push({
    package: 'pkg',
    version: '1.0.0',
    id: 'GHSA-bogus',
    severity: { band: 'BOGUS' },
  });
  assert.equal(validateOsvReport(rBad).ok, false);

  const rUnknown = cleanReport();
  rUnknown.scopes[0].packagesWithVulns = 1;
  rUnknown.scopes[0].totalVulnHits = 1;
  rUnknown.scopes[0].bySeverity = { UNKNOWN: 1 };
  rUnknown.scopes[0].findings.push({
    package: 'pkg',
    version: '1.0.0',
    id: 'GHSA-unknown-0003',
    severity: { band: 'UNKNOWN', cvssVector: null },
  });
  assert.equal(validateOsvReport(rUnknown).ok, false);
});

test('positive controls: accepts clean report and documented permitted/moderate findings', () => {
  assert.equal(validateOsvReport(cleanReport()).ok, true);

  const rMod = cleanReport();
  rMod.scopes[0].packagesWithVulns = 1;
  rMod.scopes[0].totalVulnHits = 1;
  rMod.scopes[0].bySeverity = { MODERATE: 1 };
  rMod.scopes[0].findings.push({
    package: 'pkg-mod',
    version: '1.0.0',
    id: 'GHSA-mod-0004',
    severity: {
      band: 'MODERATE',
      cvssVector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:N',
    },
  });
  assert.equal(validateOsvReport(rMod).ok, true);

  const rTriaged = cleanReport();
  rTriaged.scopes[0].packagesWithVulns = 1;
  rTriaged.scopes[0].totalVulnHits = 1;
  rTriaged.scopes[0].bySeverity = { UNKNOWN: 1 };
  rTriaged.scopes[0].findings.push({
    package: 'pkg-unk',
    version: '1.0.0',
    id: 'GHSA-triaged-0005',
    severity: { band: 'UNKNOWN', cvssVector: null },
  });
  assert.equal(validateOsvReport(rTriaged, { allowedIds: ['GHSA-triaged-0005'] }).ok, true);
});
