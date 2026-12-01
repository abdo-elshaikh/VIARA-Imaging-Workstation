# 32 - Dependency and Licence Audit (W6, Phase 13)

**Auditor:** independent workstream W6 (did not build this code). **Date:** 2026-12-01.
**Audited dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034` (verified unchanged before and after this workstream).
**Sources:** `apps/viewer/package-lock.json` (lockfile v3, 276 entries), `apps/desktop/package-lock.json` (lockfile v3, 286 entries), installed `node_modules/*/package.json` licence fields, `npm audit` output. No licence was guessed: every licence below is copied from the lockfile; the single `MISSING` entry was checked against the installed `LICENSE` file.

## 1. Headline

- Viewer: **276** lockfile packages - **101 production, 175 dev**. Desktop: **286** packages, **all dev-flagged** (Electron itself is a `devDependency` that becomes the shipped runtime - see section 3).
- **Zero copyleft licences** in either tree: no GPL, LGPL, AGPL, MPL, EPL, CDDL or SSPL anywhere (case-insensitive scan of all 562 licence fields).
- Production licences (viewer, 101): MIT 68, ISC 19, BSD-3-Clause 5, Apache-2.0 2, `(MIT AND Zlib)` 2, Python-2.0 1, CC-BY-4.0 1, BSL-1.0 1, `(WTFPL OR MIT)` 1, MISSING 1 (`rechoir` - MIT text in its installed `LICENSE` file, metadata field absent).
- **Commercial redistribution risk: LOW.** Every production licence is permissive. The only conditions are attribution/notice preservation (MIT/ISC/BSD/Apache-2.0/BSL-1.0/Python-2.0) and, for `caniuse-lite` (CC-BY-4.0, a browser-compat *dataset* shipped only as build-time data), attribution. No copyleft source-disclosure obligation is triggered by shipping the viewer or the Electron app.
- **OHIF is NOT a dependency.** The viewer does not bundle OHIF; OHIF 3.12.6 exists only in the VIARA reference repo as the pre-existing integration. No OHIF licence obligation arises from this codebase.
- **Vulnerability audit: INCONCLUSIVE (environment-blocked).** `npm audit` (online) is blocked by the VM egress policy (`403 Forbidden - policy_denied`, `zz_managed_internal_spaces_package_registries`); `npm audit --offline` prints `found 0 vulnerabilities`, but no advisory database is reachable offline, so that zero is **not** evidence of a clean bill. No transitive vulnerability audit has ever been completed for this project (the G3 review also only listed dependencies). This is finding **A6-08 (P2)**.
- One metadata gap: `rechoir@0.6.2` (prod, transitive via `shelljs` from `@kitware/vtk.js`) has no licence field in the lockfile or its `package.json`, although its installed `LICENSE` file is MIT text. Finding **A6-09 (P3)**.

## 2. Direct production dependencies - viewer

| Package | Version | Licence | Purpose | Redistribution note |
|---|---|---|---|---|
| `@cornerstonejs/core` | 5.24.0 | MIT | DICOM rendering engine (viewport, cache, image loader host) | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/dicom-image-loader` | 5.24.0 | MIT | DICOM decoding (WADO-URI/RS, workers, WASM codecs) | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/tools` | 5.24.0 | MIT | Measurement / annotation / MPR / segmentation tools | Permissive; commercial redistribution OK with notice. |
| `dicom-parser` | 1.8.21 | MIT | DICOM tag parsing (local import) | Permissive; commercial redistribution OK with notice. |
| `events` | 3.3.0 | MIT | Node events polyfill (load-bearing: xmlbuilder2 EventEmitter) | Permissive; commercial redistribution OK with notice. |
| `react` | 18.3.1 | MIT | UI framework | Permissive; commercial redistribution OK with notice. |
| `react-dom` | 18.3.1 | MIT | UI rendering | Permissive; commercial redistribution OK with notice. |

## 3. Desktop runtime

| Package | Version | Licence | Purpose | Redistribution note |
|---|---|---|---|---|
| `electron` (devDependency that ships as the runtime) | ^45.5.0 (installed 45.5.0) | MIT | Desktop shell runtime (Chromium + Node main process) | Permissive; commercial redistribution OK with notice. Electron binaries are MIT-licensed; Chromium third-party notices ship as `LICENSES.chromium.html` in the AppImage (verified present in the extracted tree). |
| `electron-builder` (devDependency, build-time only) | ^26.18.0 | MIT | AppImage / NSIS packaging | Not shipped in the app. |
| `typescript` (devDependency, build-time only) | ^5.9.3 | Apache-2.0 | Main-process type-check/build | Not shipped in the app. |

The desktop `package-lock.json` has **0 production-flagged** packages and 286 dev-flagged ones because the shell has no runtime `dependencies` at all - its only runtime is Electron itself. The SBOM for the desktop is therefore the dev tree plus Electron; the full list is in `audit/security/sbom-desktop.csv` (286 rows).

## 4. Full production SBOM - viewer (101 packages, from package-lock.json)

Purpose is stated for the load-bearing packages; the remaining rows are transitive dependencies of the viewer runtime/build. Redistribution notes follow the licence family (section 6). Full machine-readable SBOMs: `audit/security/sbom-viewer.csv` (276 rows) and `audit/security/sbom-desktop.csv` (286 rows).

| Package | Version | Licence | Purpose | Redistribution note |
|---|---|---|---|---|
| `@babel/runtime-corejs3` | 7.29.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/calculate-suv` | 1.0.3 | MIT | SUV helpers (bundled via Cornerstone; PET SUV feature NOT built) | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/codec-charls` | 1.2.7 | MIT | JPEG-LS WASM decoder | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/codec-libjpeg-turbo-8bit` | 1.2.7 | ISC | JPEG WASM decoder | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/codec-libjxl` | 1.1.1 | BSD-3-Clause | JPEG XL WASM decoder | Permissive; commercial redistribution OK with notice, no endorsement. |
| `@cornerstonejs/codec-openjpeg` | 1.3.6 | MIT | JPEG 2000 WASM decoder | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/codec-openjph` | 2.4.11 | MIT | JPEG 2000 (HTJ2K) WASM decoder | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/core` | 5.24.0 | MIT | DICOM rendering engine (viewport, cache, image loader host) | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/dicom-image-loader` | 5.24.0 | MIT | DICOM decoding (WADO-URI/RS, workers, WASM codecs) | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/jpeg-lossless-decoder-js` | 2.2.1 | MIT | Lossless JPEG decoder | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/metadata` | 5.24.0 | MIT | DICOM metadata provider | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/tools` | 5.24.0 | MIT | Measurement / annotation / MPR / segmentation tools | Permissive; commercial redistribution OK with notice. |
| `@cornerstonejs/utils` | 5.24.0 | MIT | Cornerstone shared utilities | Permissive; commercial redistribution OK with notice. |
| `@kitware/vtk.js` | 36.4.1 | BSD-3-Clause | 3D volume rendering (MPR/3D viewports) | Permissive; commercial redistribution OK with notice, no endorsement. |
| `@msgpack/msgpack` | 2.8.0 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@oozcitak/dom` | 2.0.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@oozcitak/infra` | 2.0.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@oozcitak/url` | 3.0.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@oozcitak/util` | 10.0.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@types/d3-array` | 3.2.1 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@types/d3-color` | 3.1.3 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@types/d3-interpolate` | 3.0.4 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@types/offscreencanvas` | 2019.7.3 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `@types/webxr` | 0.5.5 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `adm-zip` | 0.5.17 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `argparse` | 2.0.1 | Python-2.0 | CLI arg parsing (via js-yaml, build-time) | Permissive (PSF); commercial redistribution OK. |
| `autoprefixer` | 10.7.1 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `balanced-match` | 1.0.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `baseline-browser-mapping` | 2.11.41 | Apache-2.0 | Browser baseline data (build-time, via browserslist) | Permissive; commercial redistribution OK with notice + licence copy; patent grant. |
| `brace-expansion` | 1.1.22 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `browserslist` | 4.29.6 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `caniuse-lite` | 1.0.30001829 | CC-BY-4.0 | Browser-compat data (build-time, via autoprefixer/browserslist) | Data licence (caniuse-lite dataset); attribution required; not code copyleft. |
| `clipper2-ts` | 2.0.1 | BSL-1.0 | Polygon clipping (segmentation/measurement tools) | Boost Software Licence 1.0; permissive, commercial redistribution OK. |
| `comlink` | 4.4.2 | Apache-2.0 | Worker RPC (Cornerstone workers) | Permissive; commercial redistribution OK with notice + licence copy; patent grant. |
| `commander` | 9.2.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `concat-map` | 0.0.1 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `core-js-pure` | 3.51.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-array` | 3.2.4 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-color` | 3.1.1 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-format` | 3.1.3 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-interpolate` | 3.0.1 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-scale` | 4.0.2 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-time` | 3.1.1 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `d3-time-format` | 4.1.1 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `dcmjs` | 0.52.0 | MIT | DICOM JSON model / data dictionary (via Cornerstone) | Permissive; commercial redistribution OK with notice. |
| `dcmjs/node_modules/gl-matrix` | 3.4.4 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `dicom-parser` | 1.8.21 | MIT | DICOM tag parsing (local import) | Permissive; commercial redistribution OK with notice. |
| `electron-to-chromium` | 1.5.495 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `es-errors` | 1.3.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `escalade` | 3.2.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `events` | 3.3.0 | MIT | Node events polyfill (load-bearing: xmlbuilder2 EventEmitter) | Permissive; commercial redistribution OK with notice. |
| `fast-deep-equal` | 3.1.3 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `fflate` | 0.7.3 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `fraction.js` | 5.3.4 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `fs.realpath` | 1.0.0 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `function-bind` | 1.1.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `gl-matrix` | 3.4.3 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `glob` | 7.2.3 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `hasown` | 2.0.4 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `inflight` | 1.0.6 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `inherits` | 2.0.4 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `internmap` | 2.0.3 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `interpret` | 1.4.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `iota-array` | 1.0.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `is-buffer` | 1.1.6 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `is-core-module` | 2.18.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `js-tokens` | 4.0.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `js-yaml` | 4.3.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `lodash.clonedeep` | 4.5.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `lodash.get` | 4.4.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `loglevel` | 1.9.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `loose-envify` | 1.4.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `minimatch` | 3.1.5 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `nanoid` | 3.3.20 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `ndarray` | 1.0.19 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `node-releases` | 2.0.66 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `once` | 1.4.0 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `pako` | 2.1.0 | (MIT AND Zlib) | Transitive dependency of the viewer runtime | Permissive dual licence; commercial redistribution OK. |
| `path-is-absolute` | 1.0.1 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `path-parse` | 1.0.7 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `picocolors` | 1.1.1 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `postcss` | 8.5.34 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `postcss-value-parser` | 4.2.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `react` | 18.3.1 | MIT | UI framework | Permissive; commercial redistribution OK with notice. |
| `react-dom` | 18.3.1 | MIT | UI rendering | Permissive; commercial redistribution OK with notice. |
| `rechoir` | 0.6.2 | MISSING | Module-require helper (via shelljs/vtk.js build scripts) | No licence field in lockfile/package.json metadata - see section 5.2 (LICENSE file text is MIT). |
| `resolve` | 1.22.14 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `scheduler` | 0.23.2 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `seedrandom` | 3.0.5 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `shelljs` | 0.8.5 | BSD-3-Clause | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice, no endorsement. |
| `source-map-js` | 1.3.0 | BSD-3-Clause | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice, no endorsement. |
| `spark-md5` | 3.0.2 | (WTFPL OR MIT) | Transitive dependency of the viewer runtime | Permissive; MIT terms may be chosen. |
| `supports-preserve-symlinks-flag` | 1.0.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `update-browserslist-db` | 1.4.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `utif` | 3.1.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `utif/node_modules/pako` | 1.0.11 | (MIT AND Zlib) | Transitive dependency of the viewer runtime | Permissive dual licence; commercial redistribution OK. |
| `uuid` | 9.0.1 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `webworker-promise` | 0.5.0 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `wrappy` | 1.0.2 | ISC | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |
| `wslink` | 2.5.0 | BSD-3-Clause | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice, no endorsement. |
| `xmlbuilder2` | 4.0.3 | MIT | Transitive dependency of the viewer runtime | Permissive; commercial redistribution OK with notice. |

## 5. Licence findings

### 5.1 No copyleft (verified)

Command (2026-12-01): Python scan of all 562 licence fields in both lockfiles for `GPL|AGPL|LGPL|MPL|EPL|CDDL|SSPL` (case-insensitive). Result: **0 matches**. Cornerstone3D 5.24.0 is **MIT** (not Apache-2.0 - verified in `node_modules/@cornerstonejs/core/package.json`: `MIT 5.24.0`); vtk.js 36.4.1 is **BSD-3-Clause**; dcmjs 0.52.0 MIT; dicom-parser 1.8.21 MIT; React 18.3.1 MIT; Electron 45.5.0 MIT. The WASM codecs are MIT/ISC/BSD-3-Clause (`@cornerstonejs/codec-charls` MIT, `codec-libjpeg-turbo-8bit` ISC, `codec-libjxl` BSD-3-Clause, `codec-openjpeg` MIT, `codec-openjph` MIT). No codec, engine or framework in the shipped bundle imposes source disclosure.

### 5.2 `rechoir@0.6.2` - licence metadata missing (A6-09, P3)

Lockfile and installed `package.json` carry no `license` field. The installed `node_modules/rechoir/LICENSE` file is MIT text (`Copyright (c) 2015 Tyler Kellen`, MIT permission grant - first lines verified). Parent chain (from `npm ls rechoir`): `viara-viewer -> @cornerstonejs/core -> @kitware/vtk.js -> shelljs -> rechoir`. It is a production-flagged transitive dependency (vtk.js build scripts), not code the viewer calls at runtime. Correction: record the licence as MIT (from the LICENSE file) in a licence register, or replace/pin the dependency; do not ship a NOTICE file that omits it.

### 5.3 Attribution artefacts actually shipped

- The extracted AppImage contains `LICENSE.electron.txt` and `LICENSES.chromium.html` (verified present in `squashfs-root/`). No consolidated NOTICE file for the viewer own JavaScript dependencies exists in `apps/viewer/dist/` - the bundle carries no third-party licence notices. MIT/ISC/BSD/Apache-2.0 all require the copyright notice to be preserved in redistributions; a `THIRD_PARTY_NOTICES` file (generated from this SBOM) should ship with the web dist and the desktop package before any customer release. Finding **A6-10 (P3)**.
- `@cornerstonejs/calculate-suv@1.0.3` (MIT) is bundled as a Cornerstone transitive dependency although PET SUV is out of scope and unbuilt. It creates no licence problem and no clinical claim, but it is dead weight in the bundle; recorded for completeness, not a finding.

## 6. Licence families and redistribution rules (as applied)

| Licence | Count (viewer prod) | Rule applied |
|---|---|---|
| MIT | 68 | Permissive; keep copyright notice. Commercial redistribution OK. |
| ISC | 19 | Permissive; keep copyright notice. Commercial redistribution OK. |
| BSD-3-Clause | 5 | Permissive; keep notice; no endorsement using the authors names. |
| Apache-2.0 | 2 | Permissive; keep notice + licence copy; patent grant; state changes. |
| Python-2.0 | 1 | Permissive (PSF licence). |
| BSL-1.0 | 1 | Boost Software Licence; permissive. |
| CC-BY-4.0 | 1 | Attribution for the caniuse-lite dataset; not code copyleft. |
| (MIT AND Zlib) | 2 | Either permissive licence terms. |
| (WTFPL OR MIT) | 1 | Either permissive licence terms. |
| MISSING | 1 | See section 5.2. |

## 7. Vulnerability audit - what was run and what it means

```
$ cd apps/viewer && npm audit --omit=dev
npm warn audit 403 Forbidden - POST https://registry.npmjs.org/-/npm/v1/security/audits/quick - policy_denied
{ detail: 'POST /-/npm/v1/security/audits/quick not permitted by policy',
  error: 'policy_denied', policy: 'zz_managed_internal_spaces_package_registries' }
npm error audit endpoint returned an error
$ npm audit --offline
found 0 vulnerabilities
```

Same 403 for `npm audit` (full) in `apps/viewer` and `apps/desktop` (2026-12-01). The offline zero is the absence of advisory data, not a clean audit. No `npm audit`, Snyk, OSV or Dependabot result exists for this project. A real vulnerability audit must run on a host with registry access before any release; until then the dependency risk is **NOT_VERIFIED**, not low. This is finding **A6-08 (P2)**. Note also that `npm audit` only covers known advisories in the npm registry - it would not catch the project own code risks (those are in `31-SECURITY_AND_PRIVACY_AUDIT.md`).

## 8. What this audit did NOT do

- No licence text was read in full for all 562 packages (fields + the one LICENSE file above were checked; full-text review of every transitive licence is still open).
- No vulnerability database was reachable, so no CVE check was possible (see section 7).
- No check was made of the licences of the *synthetic datasets* or of the VIARA reference repo dependencies (out of scope for this workstream; the reference repo was read-only and never built).

