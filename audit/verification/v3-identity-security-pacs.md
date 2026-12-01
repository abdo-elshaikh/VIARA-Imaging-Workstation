# Phase 22 verification — workstream V3: patient identity / security / PACS-mock integration

- **Verifier:** independent workstream V3 (did not build the code, did not audit, did not remediate).
- **Date:** 2026-12-01 (runs 18:30–18:55 UTC; local times in logs are UTC).
- **Project home:** `~/workspace/VIARA-Imaging-Workstation/`
- **Scratch / evidence:** `~/workspace/.verify-tmp/v22-v3/` (probe scripts, fixtures, logs, OSV rerun, AppImage extraction).
- **Rule compliance:** audit only. No code changes, no rebuilds, no edits to tests/source/registers, no uploads, no live-server changes (deployment on `viara.tailcdb840.ts.net` is PAUSED). Synthetic datasets only; no patient data. `references/VIARA-RCMS/` was not read, run, or imported.

## 0. Dist gate (verified FIRST)

| File | Expected md5 | Observed md5 | Result |
|---|---|---|---|
| `apps/viewer/dist/assets/index-CcSV-hHD.js` | `9e5b252fa7f0212a7f2cf33402992e58` | `9e5b252fa7f0212a7f2cf33402992e58` | MATCH |
| `apps/viewer/dist/assets/index-C-u6QcJy.css` | `880f93baef5d295fca3f0b2bab5cce46` | `880f93baef5d295fca3f0b2bab5cce46` | MATCH |

All headless legs below ran against this exact dist (served from `apps/viewer/dist`, or from byte-identical copies whose bundle md5 was re-checked inside the probe). The desktop `viewer-dist/` copy is also this exact dist (same two md5s).

## 1. Method

Three self-written headless probes (Playwright + headless Chromium, python `http.server` on :4173/:4174/:4175, unscoped mock DICOMweb on :8043, scoped mock on :8044 via `tests/headless/mock-scoped-server.mjs`), run serialised under `flock -w 1800 ~/workspace/.verify-tmp/headless.lock` with `TMPDIR=~/workspace/.verify-tmp/v22-v3`:

- `v22-v3-probe.mjs` — round 1 (37 checks, 27 pass). Four of its "failures" were harness errors, diagnosed and corrected in round 2 (see §2). Its AUD-10/SEC-02 legs never executed: node read the script before two late edits landed.
- `v22-v3-probe2.mjs` — round 2 (27 checks, 22 pass; the 5 non-passes are all explained in §2, none is a product defect).
- `v22-v3-probe3.mjs` — round 3 (5 checks, 5 pass): 4 GiB batch cap + AUD-16.
- `tests/headless/wave6-png-export-check.mjs` — re-run by me under the lock (15/15 PASS) for A3-13 chunk presence.
- Non-headless re-runs by me: OSV scan (`audit/remediation/osv-scan.mjs`), desktop navigation-policy suite (7/7), IPC validation suite (15/15 under hidden TMPDIR and under /tmp), live Electron desktop smoke under xvfb with hidden TMPDIR (exit 0), entrypoint suite (32/32), compose-mount lint (PASS), `sha256sum -c` on the Wave 5 checksums file, SBOM/NOTICE/AppImage extraction checks, Vitest for `modes`/`persistence`/`dicomweb`/`audit` (146/146).

## 2. Harness corrections (my errors, not product defects — read before judging the counts)

1. **Wrong study-count baselines (round 1).** The B-13/A2-06/A6-02 legs ran in a page that already held the 2 ISO studies, so "still 2" was the wrong expectation after the CONFLICT file legitimately imported (see 2). Round 2 used the correct baseline (phantom = 1 study).
2. **B-13 needs the base study present.** A conflicting PatientID is refused only against an already-imported study with the same StudyUID. In round 1 the CONFLICT file (phantom StudyUID) arrived in a session holding only ISO studies, so it correctly imported as a third study. Round 2 imports the phantom first: refusal names both IDs, still 1 study.
3. **A2-06 semantics.** Importing the issuer pair (A=HOSPITAL-A, B=HOSPITAL-B) into an empty viewer yields exactly 1 study: A imports, B is refused naming both issuers. This matches Wave 1's own leg (`studies === 1` from an empty viewer). The safety property is "no silent merge + both issuers named", which holds. Round 2's "still 1" expectation was therefore wrong after the phantom baseline; the correct reading is baseline+1 with B refused.
4. **Web launches do NOT auto-fetch.** The auto-fetch effect in `App.tsx` is gated on `mode === 'patient'` only. So round 1's A6-11 leg (launch with a bad token, wait, read storage) never produced a gateway call, and round 1's A6-01 "no config-origin requests" check was vacuous. Wave 1 forced the call via the DICOMweb panel's **Test connection** button; round 2 does the same, and both findings then verify decisively (401 observed → token discarded; forced call goes to the config origin with the launch token, zero to the evil origin).
5. **GUARD regex typo (mine).** My check used `/not available in Patient Viewer/i` — missing "the". The refusal text is "…is not available in **the** Patient Viewer." The corrected assertions (`/read-only/i` + `/No measurement was created/i`) pass in both rounds, and the text itself (recorded verbatim in both runs) plainly shows the refusal. Product behaviour verified; the check string was wrong.
6. **A6-08 needs a study loaded.** The JSON-accepting file input (`accept="application/json,.json"`) renders only once a study is loaded. Round 1 ran with no study, so no input existed. Round 2 imports the phantom first: the input exists and the malformed-UID JSON is rejected explicitly.

## 3. Headline numbers (my own reproduction)

- **Isolation:** ISO-A + ISO-B import → 2 study cards, both PatientIDs (`VIARA-ISO-001`, `VIARA-ISO-002`) visible, same name `Ahmed^Mohamed` never mixed.
- **B-13:** conflict refused naming `VIARA-PHANTOM-001` + `VIARA-PHANTOM-999`; still 1 study.
- **A2-06:** conflict refused naming `HOSPITAL-A` + `HOSPITAL-B`; B refused, A stands as its own study (no merge).
- **A2-08:** SOP-less re-import recognised as duplicate (`content-hash:sha256:24cb28ff…`), Slice stays 1/1, 1 study.
- **A6-02:** absurd geometry 65535×65535 refused naming the 67,108,864-px limit; sparse 1.07 GiB file refused naming 1 GiB in 1,019 ms; 4.5 GiB batch (5× 900 MiB sparse) refused naming the 4 GiB limit in 1,578 ms, 0 studies.
- **B-12:** staff seed (label `STAFF-LEAK-PROBE`, key image `STAFF-KEY-IMAGE`) surfaces in web mode (control passes) and leaks **zero** records into config-driven patient mode; launched study loads (5 frames); `Key images (0)`.
- **Guard (patient mode):** measure attempt → visible refusal ("Patient mode is read-only: measurements is not available in the Patient Viewer. Action refused: measure. No measurement was created."); no measurement created; no PNG export offered; allowed navigation works (frame 1→2 of 5). Unit matrix: `modes.test.ts` 39/39 (patient: 6 allowed, 11 refused).
- **A5-02 / B-14:** pre-stored settings token cleared on launch (`stored=null`); panel Test sends `Authorization: Bearer <redacted>` (launch token) only — the bogus staff token is never sent; panel token field empty.
- **A6-01:** pre-stored evil base `https://evil.example.org/dicom-web` → **0 requests** to the evil origin (including a forced DICOMweb call); stored base after launch = config origin `http://127.0.0.1:8044/dicom-web`; forced call goes to the config origin with the launch token.
- **A6-11:** forced 401 observed (`GET http://127.0.0.1:8044/dicom-web/studies -> 401`); token `bad-token-xyz` → `null` after the 401, `null` after a plain reload.
- **B-01:** launch panel shows expiry + "renewed automatically every 8 minutes"; clock fast-forward 8 min → "Session renewed", stored token becomes `mock-renewed-token`; a real `POST http://127.0.0.1:8044/viewer-renew` with the launch token was observed.
- **A6-08:** JSON import with `studyInstanceUID: "not-a-uid!!"` rejected with an explicit UID error; still 1 study. Dist bundle contains the `^[0-9]+(\.[0-9]+)*$` validator; `persistence.test.ts` 28/28.
- **SEC-02:** point label `hunter2barepassphrase` shows in the panel; audit log records `measurement-saved` and does **not** contain the passphrase; `audit.test.ts` 27/27.
- **AUD-10:** unknown-transfer-syntax file refused with an explicit transfer-syntax error; still 1 study.
- **AUD-16:** angle with vertex clicked twice → notice "Angle not saved: two points were the same — click three different points."; no angle measurement created.
- **A3-13:** exported PNG 32,271 bytes; **7 tEXt + 7 iTXt** chunks, all CRCs valid (independent CRC32), exact Study/Series/SOP UIDs, WW 400 / WL 40, label exact in iTXt and transliterated in tEXt; **14 entries survive** a chunk-preserving footer crop. (15/15 on the re-run.)
- **A6-03 (live Electron):** desktop smoke exit 0 under hidden TMPDIR — `mounted=true`, 0 page errors, `window.open('https://example.com')` → `DENIED-null`, `location.href` → `DENIED-stayed-on-viewer`, `navigationProbesAllDenied=true`. Navigation-policy unit suite 7/7 (allow-list empty).
- **A6-07:** IPC suite **15/15 under hidden TMPDIR** `~/workspace/.verify-tmp/v22-v3` **and 15/15 under /tmp**; live smoke: `~/.ssh/id_ed25519` rejected ("sensitive dot-directory component is not readable"); suite covers benign dot-dir acceptance (`.hidden`) and `.ssh`/`.gnupg`/`.config` rejection.
- **OSV (re-run by me, 2026-12-01 ~18:30 UTC):** viewer **25 hits, identical to the claimed set** (same package/version/ID triples; 3 CRITICAL dev, 6 HIGH = 5 prod + 1 dev, 15 MODERATE, 1 LOW; 276 packages queried). Desktop **2 hits, not 1**: the claimed `minimatch@10.2.6` MODERATE plus one **new** advisory published after the claimed scan, `GHSA-c859-jr93-m5j4` (minimatch `escape()`). Prod HIGH/CRITICAL items all still present and undispositioned (see §5).
- **SBOM / licences:** viewer SBOM 276 rows, 101 prod; licence counts exactly match doc 14: MIT 69, ISC 19, BSD-3-Clause 5, Apache-2.0 2, (MIT AND Zlib) 2, Python-2.0 1, CC-BY-4.0 1, BSL-1.0 1, (WTFPL OR MIT) 1; **0 MISSING** rows in both SBOM CSVs. `rechoir@0.6.2` = MIT confirmed from its installed LICENSE file ("Copyright (c) 2015 Tyler Kellen"); SBOM row reads `rechoir,0.6.2,MIT,False,False,transitive`.
- **NOTICE / AppImage:** final AppImage `VIARA Desktop Workstation-0.1.0.AppImage`, **128,667,808 bytes, md5 `2c8344d728a69a5d6dec4bddc57c67cc`** (matches the claimed final AppImage). Extraction (`--appimage-extract`) verified: embedded `resources/viewer-dist/assets/index-CcSV-hHD.js` md5 `9e5b252f…` and CSS md5 `880f93ba…` (the final dist); `resources/viewer-dist/NOTICE` md5 `e34fcd47…` (same as `apps/viewer/dist/NOTICE`); desktop NOTICE present **inside `app.asar` at `/NOTICE`**, 1,479 bytes, md5 `5603a9d8fee275eb05dbd7b55af0aa8b`; `LICENSES.chromium.html` present at the AppImage root.
- **A6-05:** compose mounts narrowed to `../datasets:/app/datasets:ro` + the mock script file only; `scripts/check-compose-mounts.mjs` → **PASS** (3 volume entries, none mounts the repo root).
- **SEC-07:** entrypoint suite `bash deployment/scripts/test-entrypoint-config.sh` → **ENTRYPOINT_CONFIG_TEST_RESULT PASS=32 FAIL=0** (dash + BusyBox sh, incl. CSP quote-injection cases).
- **Vitest (supporting, read-only runs):** `modes` 39/39, `persistence` 28/28, `dicomweb` 52/52, `audit` 27/27 — **146/146**.

## 4. Per-finding re-classification

Verdicts: FIXED_AND_VERIFIED / REOPENED / PARTIAL / NOT_REPRODUCIBLE / NOT_VERIFIED.

| Finding | Verdict | Evidence (this verification) |
|---|---|---|
| A5-02 (panel stale settings token) | **FIXED_AND_VERIFIED** | Probe 1: stored settings `null` after launch; panel Test sends Bearer launch token only; panel token field empty. The B-14 residual is closed on the exact dist. |
| A6-01 (stored base URL routes launch token) | **FIXED_AND_VERIFIED** | Probe 2 (decisive, forced call): 0 requests to `evil.example.org`; stored base = config origin; forced call to `127.0.0.1:8044/dicom-web` with launch token. |
| A6-02 (no web import size caps) | **FIXED_AND_VERIFIED** | All three caps headless: 65535×65535 refused naming 67,108,864 px; 1.07 GiB refused naming 1 GiB in 1,019 ms; 4.5 GiB batch refused naming 4 GiB in 1,578 ms, 0 studies. |
| A6-03 (desktop navigation policy) | **FIXED_AND_VERIFIED** | Policy unit suite 7/7 (allow-list empty) **and** live Electron smoke: `window.open` DENIED-null, navigation DENIED-stayed-on-viewer, `navigationProbesAllDenied=true`, mounted, 0 page errors. |
| A6-04 (signing / checksums) | **PARTIAL** | Checksums half: `sha256sum -c CHECKSUMS-wave5.sha256` → v9 ZIP OK, nsis.7z OK, **AppImage FAILED** — the file lists the older Wave 5 AppImage (128,663,723 bytes, sha256 `666c4baf…`), not the current re-packed final AppImage (128,667,808 bytes, md5 `2c8344d7…`). No signature, no signing config, no code-signing certificate (signing still BLOCKED). |
| A6-05 (compose repo-root mount) | **FIXED_AND_VERIFIED** | Mounts narrowed to `datasets/` + mock script; lint PASS (3 volume entries). Live `docker compose up` not run (no Docker in this VM) — the mount text and lint are the evidence. |
| A6-06 (dependency vulnerability audit) | **FIXED_AND_VERIFIED (scan) / release-gate disposition OPEN** | Scan reproduced exactly: viewer 25 hits, same IDs (see §3). Desktop now 2 hits (one new advisory since the claimed scan, not a missed hit). **Disposition remains open:** prod `adm-zip@0.5.17` 5 HIGH + 3 MODERATE, `fflate@0.7.3` 1 MODERATE, `uuid@9.0.1` 1 MODERATE; dev `tinypool@1.1.1` 2 CRITICAL, `vitest@3.2.4` 1 CRITICAL, `vite@5.4.21` 1 HIGH — all still present in the lockfiles, none upgraded or waived. (Bundle-string check: no `adm-zip`/`fflate` markers in the dist bundle — inconclusive on its own, as previously noted.) |
| A6-07 (IPC dot-component over-block) | **FIXED_AND_VERIFIED** | IPC suite 15/15 under hidden TMPDIR and under /tmp; live smoke: `~/.ssh/id_ed25519` rejected; benign dot-dirs accepted in-suite. |
| A6-08 (UID validation in JSON import) | **FIXED_AND_VERIFIED** | Headless: `not-a-uid!!` rejected with explicit UID error, 0 studies added; dist contains the `^[0-9]+(\.[0-9]+)*$` validator; persistence tests 28/28. |
| A6-09 (rechoir licence MISSING) | **FIXED_AND_VERIFIED** | LICENSE file read directly (MIT, Tyler Kellen 2015); SBOM row MIT; 0 MISSING rows in both CSVs; doc 14 §3 records it. |
| A6-10 (NOTICE shipping) | **FIXED_AND_VERIFIED** | `dist/NOTICE` present (101 prod packages, counts match doc 14); desktop NOTICE inside `app.asar` (`/NOTICE`, md5 `5603a9d8…`); viewer NOTICE inside AppImage; `LICENSES.chromium.html` at AppImage root. |
| A6-11 (rejected launch token persists) | **FIXED_AND_VERIFIED** | Probe 2 (decisive, forced 401): 401 observed, token `null` after it, `null` after plain reload. (Round 1's apparent failure was my harness never forcing a gateway call — web launches do not auto-fetch.) |
| A2-06 (IssuerOfPatientID ignored) | **FIXED_AND_VERIFIED** | Headless: conflict names `HOSPITAL-A` + `HOSPITAL-B`, second file refused, no merge (first file stands as its own study — same semantics as Wave 1's leg). |
| A2-08 (SOP-less dedupe) | **FIXED_AND_VERIFIED** | Re-import recognised as duplicate via `content-hash:sha256:24cb28ff…`; Slice 1/1; 1 study. |
| A3-13 (PNG export metadata, security side = chunk presence) | **FIXED_AND_VERIFIED** | Re-run 15/15: 7 tEXt + 7 iTXt, all CRCs valid, exact UIDs/WW/WL/label, 14 entries survive footer crop. (Pixel side belongs to V2.) |
| B-01 (token renewal) | **FIXED_AND_VERIFIED** | Renewal at 8 min, "Session renewed", stored `mock-renewed-token`; real `POST /viewer-renew` observed with the launch token. |
| B-12 (patient mode leaks staff data) | **FIXED_AND_VERIFIED** | Control seed surfaces in web mode; patient mode leaks zero staff measurements/key images; `Key images (0)`; launched study loads (5 frames). |
| B-13 (conflicting PatientID merged) | **FIXED_AND_VERIFIED** | Conflict refused naming both PatientIDs; no study added. |
| B-14 (settings token shadows launch token) | **FIXED_AND_VERIFIED** | Via A5-02 (see above): launched session uses the launch token only; pre-stored settings token is cleared and never sent. Prior coordinator verdict was PARTIAL on the A5-02 residual; that residual is now verified fixed on the exact dist. |
| B-15 (cache eviction) | **NOT_VERIFIED** | Not covered by my probes; left to V4 per the task. |
| SEC-02 (bare credential in audit log) | **FIXED_AND_VERIFIED** (for the tested shapes) | Headless: passphrase label visible in the panel, `measurement-saved` recorded, passphrase absent from the audit log; unit tests 27/27. Documented residual stands: a bare passphrase with no digit, or a multi-word passphrase, is indistinguishable from ordinary words and can still pass through (best-effort redaction). |
| SEC-06 (CSP connect-src) | **PARTIAL** | Config mechanism verified: CSP header in `deployment/nginx/security-headers.conf` (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' $viara_csp_connect_src`, `frame-ancestors 'self'`, …), loopback default in `nginx.conf:96`, env override via the explicit file `/tmp/viara-csp/connect-src.conf`, included in the server block and in the asset/index/config locations; entrypoint suite 32/32. **Enforcement in a running server: NOT_VERIFIED** — no nginx running here, no Docker in this VM, deployment paused; the earlier "live header verified" claim was not re-attempted and is not relied on. |
| SEC-07 (entrypoint escaping) | **FIXED_AND_VERIFIED** | Entrypoint suite 32/32 (dash + BusyBox sh), including CSP quote-injection cases. |
| AUD-10 (unknown transfer syntax) | **FIXED_AND_VERIFIED** | Unknown-TS file refused with an explicit transfer-syntax error; no study added. |
| AUD-16 (zero-length angle) | **FIXED_AND_VERIFIED** | Degenerate angle clicks surface "Angle not saved: two points were the same — click three different points."; no angle measurement created. |

**Counts (25 findings in scope): FIXED_AND_VERIFIED 22, PARTIAL 2 (A6-04, SEC-06), NOT_VERIFIED 1 (B-15), REOPENED 0, NOT_REPRODUCIBLE 0.**
(A6-06 is counted under FIXED_AND_VERIFIED for the scan itself; its release-gate disposition is separately OPEN.)

## 5. Open items / risks (not re-classified as fixed)

- **A6-06 disposition:** 10 prod hits still undispositioned (`adm-zip@0.5.17`: GHSA-7q85-xj36-vmfc, GHSA-8238-w5pm-2374, GHSA-j5f4-cc29-5x44, GHSA-rcw4-f5rp-g42v, GHSA-xcpc-8h2w-3j85 HIGH; GHSA-c6fg-446q-cg94, GHSA-p634-w6r4-rjp2, GHSA-vwc7-r8mq-g2x9 MODERATE; `fflate@0.7.3` GHSA-px8p-9vwx-vf98 MODERATE; `uuid@9.0.1` GHSA-w5hq-g745-h8pq MODERATE) plus 3 CRITICAL dev hits (`tinypool@1.1.1` ×2, `vitest@3.2.4` ×1). Fixed versions exist for all but one adm-zip MODERATE (GHSA-vwc7-r8mq-g2x9, none listed). No upgrade or waiver was recorded by this verification (none was attempted — audit only).
- **A6-04:** the current final AppImage has no checksum entry anywhere (CHECKSUMS-wave5 covers the superseded Wave 5 AppImage); signing remains blocked (no certificate).
- **SEC-06:** CSP enforcement in a running server was not observed live in this verification.
- **Live PACS / real backend gateway / real portal launch:** NOT_VERIFIED — not attempted; deployment is PAUSED and no production changes were made. The mock gateway on :8043/:8044 was the integration environment throughout.

## 6. Commands to reproduce the key verifications

Dist gate + OSV (read-only; the OSV script overwrites `audit/remediation/osv-scan-results.json` — back it up first and restore it after comparing):

```bash
cd ~/workspace/VIARA-Imaging-Workstation
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css
cp audit/remediation/osv-scan-results.json ~/workspace/.verify-tmp/v22-v3/osv-scan-results-claimed.json
node audit/remediation/osv-scan.mjs   # writes audit/remediation/osv-scan-results.json; compare, then restore the backup
```

Headless probes (serialise with the shared lock; never nest flock):

```bash
flock -w 1800 ~/workspace/.verify-tmp/headless.lock env TMPDIR=/home/hatch/workspace/.verify-tmp/v22-v3 node /home/hatch/workspace/.verify-tmp/v22-v3/v22-v3-probe2.mjs
flock -w 1800 ~/workspace/.verify-tmp/headless.lock env TMPDIR=/home/hatch/workspace/.verify-tmp/v22-v3 node /home/hatch/workspace/.verify-tmp/v22-v3/v22-v3-probe3.mjs
flock -w 1800 ~/workspace/.verify-tmp/headless.lock env TMPDIR=/home/hatch/workspace/.verify-tmp/v22-v3 node tests/headless/wave6-png-export-check.mjs
```

Desktop (no rebuild — uses the prebuilt `apps/desktop/dist/` and the exact viewer dist):

```bash
cd apps/desktop
TMPDIR=/home/hatch/workspace/.verify-tmp/v22-v3 node --test scripts/test-navigation-policy.mjs
TMPDIR=/home/hatch/workspace/.verify-tmp/v22-v3 node --test scripts/test-ipc-validation.mjs
TMPDIR=/home/hatch/workspace/.verify-tmp/v22-v3 VIARA_DESKTOP_SMOKE_TEST=1 ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a ./node_modules/.bin/electron .
```

SBOM / NOTICE / AppImage / misc:

```bash
cd ~/workspace/VIARA-Imaging-Workstation
python3 -c "import csv; from collections import Counter; rows=list(csv.DictReader(open('audit/security/sbom-viewer.csv'))); print(len([r for r in rows if r['dev']=='False']), Counter(r['license'] for r in rows if r['dev']=='False'), sum(1 for r in rows if r['license']=='MISSING'))"
head -3 apps/viewer/node_modules/rechoir/LICENSE
sha256sum -c artifacts/validation/CHECKSUMS-wave5.sha256   # expect: AppImage FAILED (stale entry), v9 ZIP + nsis.7z OK
md5sum "apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage"   # 2c8344d728a69a5d6dec4bddc57c67cc, 128,667,808 bytes
# extract: ./AppImage --appimage-extract ; check squashfs-root/resources/viewer-dist/{assets/index-CcSV-hHD.js,NOTICE}
#   and asar extract resources/app.asar <dir> ; check <dir>/NOTICE (md5 5603a9d8fee275eb05dbd7b55af0aa8b)
bash deployment/scripts/test-entrypoint-config.sh   # ENTRYPOINT_CONFIG_TEST_RESULT PASS=32 FAIL=0
node scripts/check-compose-mounts.mjs               # COMPOSE MOUNT CHECK: PASS
cd apps/viewer && npx vitest run src/lib/modes.test.ts src/lib/persistence.test.ts src/lib/dicomweb.test.ts src/lib/audit.test.ts  # 146/146
```

Fixtures crafted for this verification (pydicom 3.0.2 in `datasets/.venv`, written to `~/workspace/.verify-tmp/v22-v3/fixtures/`, repo untouched): `W2-ISSUER-A/B.dcm` (same StudyUID + PatientID `VIARA-ISO-001`, issuers `HOSPITAL-A`/`HOSPITAL-B`), `W2-NOSOP.dcm` (SOPInstanceUID deleted), `W2-ABSURD.dcm` (Rows=Cols=65535), `SPARSE-1GB.dcm` (ISO-A-0001 truncated sparse to 1,149,239,296 bytes).
