# 14 — License-Compliance Register

**Status: register created 2026-12-01 (Wave 4, A1-06). This is a
consolidated register of what exists — it is NOT a legal opinion and
does NOT claim a complete compliance sign-off. No copyleft licence
is present in the shipped viewer closure; that is the only
compliance claim this document makes, and it is evidenced by the
SBOM CSVs below.**

## 1. What exists (and where)

| Artefact | Path | Contents |
|---|---|---|
| Viewer SBOM | `audit/security/sbom-viewer.csv` | 276 rows (one per lockfile package): package, version, licence, dev flag, direct flag, purpose |
| Desktop SBOM | `audit/security/sbom-desktop.csv` | 286 rows, same columns |
| Dependency + licence audit (doc 32) | `audit/security/32-DEPENDENCY_AND_LICENSE_AUDIT.md` | Full analysis: production closure, licence counts, copyleft scan, per-package notes |
| OSV vulnerability scan | `audit/remediation/osv-scan-results.json` (generator: `audit/remediation/osv-scan.mjs`) | Viewer 25 hits (3 CRITICAL, 6 HIGH, 15 MODERATE, 1 LOW); desktop 1 MODERATE; generated 2026-12-01T15:03:00Z |
| Viewer NOTICE (build-time) | `apps/viewer/dist/NOTICE` (generator: `scripts/generate-notice.mjs`, wired as `postbuild` in `apps/viewer/package.json`) | 101 production packages grouped by licence, regenerated on every build |
| This register | `docs/reverse-engineering/14-license-compliance-register.md` | Consolidation + doc-04 flag resolutions + the rechoir gap (A6-09) |

No SBOM *generator* script exists in the repo — the two SBOM CSVs
were produced by hand during doc 32 and are maintained by manual
row edit. The NOTICE generator (`scripts/generate-notice.mjs`) is
the only regenerable licence listing: it re-derives the production
closure from `apps/viewer/package-lock.json` on every build, so a
new production dependency (or a licence change) shows up in the
next build's NOTICE automatically. It does NOT regenerate the SBOM
CSVs; if the dependency set changes, the CSVs must be re-derived
and this register updated in the same change.

## 2. The shipped viewer closure (101 production packages)

From `apps/viewer/package-lock.json` (lockfileVersion 3): 276
packages total — **101 production, 175 dev**. Production =
lockfile entries without the `dev` flag (the classification doc 32
used; the NOTICE generator reproduces it exactly — 101 on
2026-12-01).

Production licences (after the rechoir correction, §3):

| Licence | Count |
|---|---|
| MIT | 69 |
| ISC | 19 |
| BSD-3-Clause | 5 |
| Apache-2.0 | 2 |
| (MIT AND Zlib) | 2 |
| Python-2.0 | 1 |
| CC-BY-4.0 | 1 |
| BSL-1.0 | 1 |
| (WTFPL OR MIT) | 1 |
| **MISSING** | **0** |

**Zero copyleft** (no GPL / LGPL / AGPL / MPL / EPL / CDDL / SSPL)
in the production closure — verified by doc 32 §4 against the
installed packages. Commercial redistribution risk: LOW. The only
conditions are attribution / notice preservation (MIT / ISC / BSD /
Apache-2.0 / BSL-1.0 / Python-2.0) and, for `caniuse-lite`
(CC-BY-4.0, a browser-compat *dataset* shipped only as build-time
data), attribution. No copyleft source-disclosure obligation is
triggered by shipping the viewer or the Electron app.

Notes carried from doc 32:

- **OHIF is NOT a dependency** of the viewer or the desktop app.
  The VIARA backend's OHIF integration is a separate deployment;
  nothing OHIF ships in this bundle.
- **Electron is MIT.** The desktop shell has no runtime
  `dependencies` at all — its `package-lock.json` is 286 packages,
  all dev-flagged, because the shell's only runtime is Electron
  itself (a `devDependency` that becomes the shipped runtime).
  `LICENSES.chromium.html` was verified present in the extracted
  AppImage (doc 32 §3).
- **`@cornerstonejs/calculate-suv@1.0.3` (MIT)** is bundled as a
  Cornerstone transitive dependency although PET SUV is out of scope
  and unbuilt. No licence problem, no clinical claim; dead weight
  in the bundle, recorded for completeness.
- **No check was made of the licences of the synthetic datasets**
  or of the VIARA reference-repo dependencies (out of scope; the
  reference repo was read-only and never built).

## 3. rechoir@0.6.2 — the licence gap (A6-09) — RESOLVED, recorded

- **Package:** `rechoir@0.6.2`, production transitive dependency.
  Parent chain (from `npm ls rechoir`): `viara-viewer →
  @cornerstonejs/core → @kitware/vtk.js → shelljs → rechoir`. It is
  a vtk.js build-script dependency, not code the viewer calls at
  runtime.
- **Gap:** no licence field in `package-lock.json` or in the
  installed `apps/viewer/node_modules/rechoir/package.json`, so the
  SBOM reported it as MISSING — the only MISSING row in the viewer
  SBOM.
- **Resolution:** the installed `apps/viewer/node_modules/rechoir/LICENSE`
  file is MIT text — `Copyright (c) 2015 Tyler Kellen`, MIT
  permission grant (first lines verified 2026-12-01, doc 32 §5.2).
  **Licence recorded: MIT.**
- **Where recorded:**
  - `audit/security/sbom-viewer.csv`: the rechoir row now reads
    `rechoir,0.6.2,MIT,False,False,transitive`. The CSV has no note
    column, so the source (LICENSE file, MIT text) is recorded here
    in this register and in the NOTICE generator's override comment —
    the CSV row itself carries only the corrected licence value.
  - `apps/viewer/dist/NOTICE`: the build-time generator lists
    `rechoir@0.6.2` under MIT with the note "no licence field in
    package.json; MIT text in node_modules/rechoir/LICENSE
    ('Copyright (c) 2015 Tyler Kellen')".
  - `scripts/generate-notice.mjs`: the override lives in code
    (`LICENSE_FILE_OVERRIDES`), keyed by `rechoir@0.6.2`, with a
    comment. A future package with missing metadata must get a
    deliberate override there — the generator exits non-zero rather
    than silently omitting a package.
- **Not done:** `node_modules` and `package-lock.json` were NOT
  edited to fake a licence field (forbidden by the finding).
  Upstreaming a licence field to rechoir (PR) was not attempted in
  this wave — recorded here as an open nicety, not a blocker.

## 4. Doc-04 flag resolutions

`docs/reverse-engineering/04-reference-limitations.md` flagged
three licence items for follow-up. All three concern **reference
products evaluated in Phase 1, not shipped code** — none of them
is a dependency of the viewer or the desktop app:

| Flag (doc 04) | Resolution |
|---|---|
| ITK-SNAP — GPL-3.0, copyleft-blocked for closed reuse | **Stands as a block on adoption.** ITK-SNAP is a reference product only; no ITK-SNAP code ships in the viewer or desktop. If ITK-SNAP code were ever reused, GPL-3.0 would apply — the block is recorded, not waived. |
| InVesalius — GPL-2.0 vs GPLv3 conflict, unresolved | **Stands as unresolved for the reference product.** InVesalius is a reference product only; no InVesalius code ships. The conflict matters only if InVesalius code were adopted — it has not been. |
| VTK.js licence — secondary source, re-check official LICENSE before SBOM | **Resolved.** `@kitware/vtk.js@36.4.1` is **BSD-3-Clause** — confirmed from the installed `apps/viewer/node_modules/@kitware/vtk.js/package.json` `license` field and the SBOM row (`@kitware/vtk.js,36.4.1,BSD-3-Clause,False,False,transitive`). VTK.js *is* a shipped transitive dependency (via `@cornerstonejs/core`); its licence is permissive and recorded. |

Doc 04 §6 also notes that Weasis (EPL) and ITK-SNAP / InVesalius /
Horos (copyleft) need legal review before any code reuse in a
closed product, and that libraries (ITK, VTK, codecs) are the
reusable layer, not the apps. That guidance stands: this register
covers the *shipped* dependency set; any future adoption of a
reference product's code needs its own licence review first.

## 5. Desktop build notices (A6-10, desktop half)

- The viewer `dist/NOTICE` rides into the desktop package
  automatically: `apps/desktop/scripts/copy-viewer-dist.mjs` copies
  the whole `dist/` dir (`fs.cpSync(src, dest, { recursive: true })`)
  into `apps/desktop/viewer-dist/` on every pack. It covers the
  **viewer** production closure (101 packages).
- The desktop shell's own dependency set (Electron + build tooling,
  `audit/security/sbom-desktop.csv`, 286 rows, all dev-flagged) does
  NOT have its own generated NOTICE in this wave. Electron itself
  is MIT and `LICENSES.chromium.html` is present in the AppImage
  (doc 32 §3). A desktop-shell NOTICE generated from
  `sbom-desktop.csv` is recorded here as **not produced** — the
  AppImage was deliberately not re-packed in Wave 4, and a
  desktop NOTICE belongs with a desktop pack, not with the viewer
  build.
- The OSV scan covers the desktop lockfile too (1 MODERATE hit);
  see `audit/remediation/osv-scan-results.json`.

## 6. What is still missing / not claimed

- No LICENSE file at the repo root and no standalone SBOM file
  (`SBOM.json` / `SBOM.spdx.json`) — the SBOMs are the two CSVs in
  `audit/security/`. A machine-readable SPDX/CycloneDX SBOM was not
  produced in this wave.
- The SBOM CSVs are manually maintained (no generator). If the
  dependency set changes and the CSVs are not re-derived, they go
  stale — the NOTICE generator mitigates this for the viewer
  production closure only.
- The OSV scan (25 viewer hits: 3 CRITICAL, 6 HIGH) is a
  vulnerability record, not a licence record; its disposition is a
  release-gate decision, still required (Wave 3 evidence). It is
  listed here only so the two registers are not confused.
- This register is not a legal opinion. Redistribution decisions
  (especially the desktop AppImage / Windows installer, which the
  user builds himself) should be reviewed against the NOTICE +
  SBOMs before any external distribution.
