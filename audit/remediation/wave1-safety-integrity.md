# Wave 1 — Safety & Integrity remediation evidence

**Date:** 2026-12-01 (EET).
**Scope:** 12 findings — A2-01, A2-02, A3-01, A5-01, A5-02 (P1); A2-06, A2-08, A2-09, A3-06, A6-01, A6-02 (P2); A6-11 (P3).
**Pre-fix dist:** `apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`.
**Post-fix dist:** `apps/viewer/dist/assets/index-C5IE8YRr.js`, md5 `5b5759f3986e44a2804ab2d356d8ec99`
(built ONLY via `npm run build:verified`; mount gate PASS, 0 page errors.
An intermediate build `index-vfgojMde.js` md5 `9a24d6ab1cd90ca87191b1f41c380b94` was superseded by the
MPR-banner wording change — same source otherwise. The D-transient bad build did NOT recur.)
**Status of every finding below:** `FIXED_NOT_VERIFIED` (Phase 22 re-audit to verify).
**Release:** STILL NOT APPROVED — engineering prototype, never clinical/diagnostic use.
Deployment to the live server remains PAUSED (user instruction 2026-12-01 13:05 EET); no server changes were made.

## How to reproduce

```bash
cd ~/workspace/VIARA-Imaging-Workstation/apps/viewer
npx tsc -b
npm test   # expect 579/579, 0 failures
# headless probe (all 18 legs incl. A6-02b/c) — serves a fresh dist copy with a
# test config.json declaring the scoped mock gateway origin:
cd ~/workspace/.verify-tmp/wave1
TMPDIR=~/workspace/.verify-tmp/wave1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node wave1-probe.mjs
# headless regression (each check takes the lock itself; do NOT wrap the
# whole loop in an outer flock — outer + inner flock self-deadlocks):
cd ~/workspace/VIARA-Imaging-Workstation
for c in modes-check milestone-c-check milestone-d-probe milestone-e-check milestone-f-check \
  flip-rotate-pixel-diff import-integrity-check remediation-check phase2-remediation-check cache-eviction-check; do
  TMPDIR=~/workspace/.verify-tmp/wave1 flock -w 1800 ~/workspace/.verify-tmp/headless.lock node "tests/headless/$c.mjs"
done
```

Probe harness: `~/workspace/.verify-tmp/wave1/wave1-probe.mjs`, results in
`wave1-probe-results.json`, screenshots in `shots/`, exports in `pngs/`.
After-screenshots copied to `artifacts/audit/screenshots/after/`.

## Adjudication — A2-01 vs A5-01 (different root causes; both fixed)

- **A5-01** is a missing import-time gate: the loader rejects an unknown syntax, but the app
  swallows it (`createImage.js` passes `reject` into `decodePromise.then(...)`, core's
  `setStack` uses allSettled, and the Viewport `IMAGE_LOAD_ERROR` handler expects
  `reason.imageId` while the actual rejection is `{error, dataSet}` with no `imageId`).
- **A2-01** is a decoder returning a wrong-length array without error (the loader accepts it,
  the app trusts it). The pixel-count validation is the backstop covering A5-01's class if a
  syntax ever slips the gate.

## Per-finding before → after

### A2-01 (P1) — JPEG Lossless 4.57 silent black viewport
- **Before:** slice shown, viewport std 12.1, mean 1.7, no error (12288 values for a 4096-pixel
  1-sample image, 3x; same payload decodes byte-exact with ffmpeg).
- **Fix:** `lib/dicom.ts` `decodedPixelCountError(rows, columns, numberOfComponents, actualLength)`
  (expected = rows*columns*components); `Viewport.tsx` validates at stack start
  (`stackStartDecodeError`) and on every render (`onRendered`), and suppresses the
  `Slice N / M` status line while an init error is set.
- **After:** probe PASS — `slice=false`, viewport error
  `Could not load this image: it failed to decode — Decoded pixel data has 12288 values but
  64x64 with 1 component(s) needs 4096 — the decoder returned a corrupt f…`, pageErr=0.
  Screenshot: `artifacts/audit/screenshots/after/w1-a201-jpeglossless.png`.

### A5-01 (P1) — unsupported transfer syntax silent black viewport
- **Before:** 1 study, no import error; viewport error only at load time.
- **Fix:** `LOADER_SUPPORTED_TRANSFER_SYNTAXES` (25 UIDs mirroring the loader's
  `decodeImageFrame.js`, including its `3.2.840.10008.1.2.4.96` typo, deliberately);
  `validateDicomIntegrity` refuses a missing or out-of-set transfer syntax naming it.
- **After:** probe PASS — 0 studies, import error
  `Unsupported transfer syntax 1.2.840.10008.1.2.4.99 in file UNKNOWN-TS-0001.dcm — this
  viewer cannot decode it (no decoder for this transfer syntax…)`, pageErr=0.

### A2-02 (P1) — MONOCHROME1 inverted polarity (viewport AND export)
- **Before:** viewport L=1.2 R=190.2 (left dark, right bright — inverted); export L=0.0 R=255.0.
- **Fix:** `photometricInvertDefault()` (true iff MONOCHROME1); `invert` seeded from it at series
  assignment, import auto-select, and both comparison prior-state paths in `App.tsx`; the
  PNG export renders VOI + the slot's invert (it previously rendered raw pixels).
- **After:** probe PASS — viewport L=188.2 R=0.8, export L=255.0 R=0.0 (left bright / right
  dark). Screenshot/export: `w1-a202-mono1.png` (both dirs).
  Note: the A2-02 leg uses a patched fixture (`W1-MONO1.dcm`, WC/WW 2000/2000) because the
  original window [0,250] saturates both stored values (1000/3000) to white.

### A3-01 (P1) — PNG export ignores flip/rotate
- **Before:** flip: base-vs-flipped total=0; rotate: base-vs-rotated total=0.
- **Fix:** `handleExportPng` rewritten in `App.tsx`: validates the decoded pixel count first,
  reads live camera state at export time (`getRotation()`, `camera.flipHorizontal/flipVertical`),
  composites `translate → rotate(+rotation°) → scale(flipH?-1:1, flipV?-1:1)` — rotate-then-scale
  composes as flips-first-then-clockwise-rotation, the Cornerstone convention; output dims swap
  for 90°/270°; footer follows the swapped height; metadata carries a `Display transform: …`
  line when transformed (`export.ts` `buildExportMetadata` gains the optional input).
- **After:** probe PASS — flip: base-vs-flipped total=38700, **flipped-vs-mirror-ref total=0
  (pixel-exact)**; rotate: base-vs-rotated total=78300, vs ROTATE_270(CW) total=0 (vs
  ROTATE_90(CCW) 42300). Display direction confirmed clockwise (A3-01-dir PASS: display
  clockwise, export clockwise top=255.0 bottom=0.0). Exports:
  `w1-a301-base.png`, `w1-a301-flipped.png`, `w1-a301-rotated.png`.
  **Probe-harness bug found and fixed while verifying:** `pngTransform` transposed the whole
  PNG (footer makes it wider than the image region), moving the image region — the reference
  was garbage (flipped-vs-mirror-ref 39150 even for a pixel-exact flip). It now crops to the
  image region before transposing.

### A5-02 (P1) — B-14 residual: panel mount-time state sends a stored settings token on a launch
- **Before:** panel field held `bogus-staff-settings-token`; no request reached the scoped mock
  in the probe (`auth=[]` — see harness bug below).
- **Fix:** `DicomWebSettings` takes `launchActive`; a `useEffect` drops the state token when a
  launch becomes active; `effectiveToken()` passes NO explicit token in launched mode
  (`resolveDicomWebToken(undefined)`, read fresh from sessionStorage at call time); both fields
  show the launch values and are disabled in launched mode.
- **After:** probe PASS — `auth=[Bearer <launch-token>]` only, panel token field `""`, stored
  settings `null`. **This closes B-14** (was PARTIAL).
  **Probe-harness bugs found and fixed:** (1) the route pattern `**/8044/**` never matches
  `http://127.0.0.1:8044/…` (the port is preceded by `:`, not `/`) — the pre-fix `auth=[]`
  was a pattern bug, not "no request reached the mock"; now `**/127.0.0.1:8044/**`.
  (2) the `sentBogus` check compared against a literal `'Bearer <redacted>'` (vacuously true);
  it now checks the actual pre-seeded staff token.

### A2-06 (P2) — IssuerOfPatientID ignored, same PatientID under different issuers merges
- **Before:** 1 study, no import error, both issuers not named.
- **Fix:** `IssuerOfPatientID` (0010,0021) read in `parseDicomFile`, carried on `Study`,
  included in the identity key; `checkImportBatch` refuses same-PatientID/different-issuer
  conflicts naming BOTH issuers (missing issuer is not conflicting data, in both branches);
  `verifyNoMixing` check 6 and `canCompare` refuse the same; `StudyBrowser` shows
  `ID: <pid> (Issuer: <issuer>)`.
- **After:** probe PASS — conflict names `HOSPITAL-A` + `HOSPITAL-B` for PatientID
  `VIARA-ISO-001`; 1 study remains.

### A2-08 (P2) — SOP-less file cannot be deduped; re-import doubles the stack
- **Before:** `Slice 1/2` on re-import, no duplicate message.
- **Fix:** SOP-less files get `contentHash` (SHA-256 via WebCrypto, FNV-1a 64-bit fallback,
  prefixed `sha256:` / `fnv1a64:`); `dedupeKey` is `sop:<uid>` or `content:<hash>`;
  `checkImportBatch` / `groupIntoStudies` / `mergeStudies` dedupe on it.
- **After:** probe PASS — re-import recognised as duplicate
  (`content-hash:sha256:24cb28ff…`), `Slice 1/1`, no doubling. Different SOP-less files
  (different hashes) are both accepted (unit test).

### A6-01 (P2) — stored base URL routes the scoped launch token to an arbitrary origin
- **Before:** 1 request to `https://evil.example.org/dicom-web/studies` with Bearer; stored base stayed evil.
- **Fix:** launched sessions resolve the gateway ONLY from runtime config
  (`resolveLaunchBaseUrl`, validated http/https + host); `App` calls `clearStoredBaseUrl()` on
  launch success; renewal effect + patient auto-fetch use the config origin; the panel shows
  the config origin (disabled) in launched mode and refuses explicitly with no request when
  none is configured. `resolveDefaultBaseUrl` ignores invalid stored/config values.
- **After:** probe PASS — `evilReqs=0`, stored base after launch = config origin
  `http://127.0.0.1:8044/dicom-web`.

### A6-11 (P3, safety) — gateway-rejected launch token stays in sessionStorage
- **Before:** token `bad-token-xyz` survived the 401 and a reload.
- **Fix:** `discardRejectedLaunchToken` in `lib/dicomweb.ts`: on HTTP 401 or 403 in
  `fetchDicomWeb`, if the sent token equals the stored launch token, discard it (token +
  expiry via `discardLaunchToken`); tries `options.storage` first, then global sessionStorage.
  The URL fragment was already stripped at parse time (`settleLaunchAttempt`).
- **After:** probe PASS — `tokAfter401=null`, `tokAfterReload=null`.

### A3-06 (P2) — tilted (20°) acquisition silently reformatted to world axes
- **Before:** MPR ready, the word "tilt" matched only the `TILT-0001` filename, no `20`.
- **Fix:** `acquisitionTilt(sliceNormal)` in `lib/mpr.ts` (angle to nearest world axis, 0–90°,
  sign-independent; `tilted` when > 5° — header cosines are exact to ~1e-6, so 5° is far above
  noise while catching real gantry tilt; zero/non-finite normal reports 0°); `MprView` renders
  a `role="alert"` banner: `Tilted acquisition: 20.0° from the axial plane — reformats use
  world axes.` + world-axes vs acquisition-axes explanation. The degrees are in the banner's
  first sentence (the probe matches `/tilt[^.\n]{0,80}/i` then `/20/`).
- **After:** probe PASS — `mprReady=true warns=true text=[Tilted acquisition: 20…]`.
  Fixture verified: slice normal is exactly 20.00° from axial (IOP row [1,0,0], column
  [0, cos20°, sin20°]). Screenshot: `w1-a306-tilted-mpr.png`.

### A2-09 (P2) — measurement tools silently dead on uncalibrated images
- **Before:** readout stayed at the hint `Measure: click two points on the image.`; clicks did nothing.
- **Fix:** `Viewport.displayGeometry()` builds an `ImageGeometry` from `viewport.getImageData()`
  (origin/direction/spacing/dimensions — the loader's defaults for missing IPP/IOP/spacing)
  when `img.geometry` is null, reused by `canvasPointToPixel` and `toCanvas` (so overlays render
  too). Calibrated behaviour unchanged; downstream already stores `valueMm: null` + `valuePx`
  and renders `… px (uncalibrated — pixels only)`. Also addresses DIC-03 (PARTIAL).
- **After:** probe PASS — two clicks → `Distance: 8.1 px (uncalibrated — pixels only)`.
  Screenshot: `w1-a209-uncal.png`.

### A6-02 (P2) — no web import size cap / unbounded encapsulated decode
- **Before:** 1.07 GiB file took 38,401 ms, imported as 1 study, no error; absurd-geometry file
  imported as 1 study.
- **Fix:** caps in `lib/dicom.ts` — per-file **1 GiB** (checked on `file.size` BEFORE
  `file.arrayBuffer()`), per-batch **4 GiB** (whole batch refused in `importFiles` before any
  parse), per-frame **64M px**, per-file **256M px** (declared-geometry check in
  `validateDicomIntegrity`, pre-decode, all syntaxes). The internal patient-fetch path is
  exempt from the batch cap only (a legitimately large launched study must still load); each
  fetched file is still subject to the per-file cap in `parseDicomFile`.
- **After:** probe PASS — A6-02a: 65535×65535 (4,294,836,225 px) refused naming the 67,108,864-px
  limit; A6-02b: 1.07 GiB refused in **8,110 ms** (was 38,401 ms) naming `1 GiB`;
  A6-02c: 4.19 GiB batch refused in **5,086 ms** naming `4 GiB`, 0 studies.

## Unit tests added (46 new; 533 → 579, 0 failures)

- `dicom-import.test.ts`: A5-01 (real UNKNOWN-TS fixture + supported set), A2-01
  (decodedPixelCountError incl. the 3x case), A2-02 (photometricInvertDefault), A2-06
  (issuer conflicts incl. missing-issuer non-conflict), A2-08 (content-hash stability,
  dedupeKey, SOP-less duplicate + distinct-hash acceptance), A6-02 (1 GiB cap before
  `arrayBuffer` — trap File, absurd geometry, normal geometry).
- `dicomweb.test.ts`: A6-01 (clearStoredBaseUrl), A6-11 (401/403 discard launch token;
  settings token NOT discarded; no stored launch token → nothing discarded).
- `runtimeConfig.test.ts`: A6-01 (`isValidDicomWebBaseUrl`, `resolveLaunchBaseUrl`,
  `resolveDefaultBaseUrl` invalid-stored fallback).
- `mpr.test.ts`: A3-06 (`acquisitionTilt` axial/coronal/sagittal, 20° fixture vector, 4°/6°
  threshold, zero/NaN normal).
- `export.test.ts`: A3-01 (display-transform metadata line, incl. empty-string omission).
- `sync.test.ts` / `launch-isolation.test.ts`: A2-06 (`canCompare` / `verifyNoMixing` issuer
  refusal naming both issuers; missing issuer not a mismatch).
- Existing tests were NOT modified to weaken anything; no thresholds lowered.

## Harness changes (setup reflecting the new security contract — assertions unchanged)

- `tests/headless/modes-check.mjs`: serves a COPY of dist whose `config.json` declares the mock
  gateway origin (`http://127.0.0.1:8043`, `viewerMode: 'web'`); the M-g leg no longer
  pre-seeds a stored base URL into sessionStorage (a launched session must never use one).
- `tests/headless/remediation-check.mjs`: new renew-dist copy on :4175 with `config.json`
  declaring `http://127.0.0.1:8044/dicom-web` (the `/dicom-web` suffix is what
  `viewerRenewUrlFromDicomWebBase` requires); the R6 leg runs against :4175 instead of the
  pre-seeded stored base.
- `tests/headless/phase2-remediation-check.mjs`: P2-AUD10 updated to the A5-01 contract — the
  unknown-TS file is now refused at import (explicit error naming the syntax, zero studies),
  superseding the phase-2 expectation of a `Could not load stack` error inside the viewport.
  The requirement (explicit error, never a silent black viewport) is satisfied more strongly.
- `~/workspace/.verify-tmp/wave1/wave1-probe.mjs` (Wave 1 probe, not shipped): `pngTransform`
  crops to the image region before transposing; A5-02 route pattern fixed to
  `**/127.0.0.1:8044/**`; `sentBogus` now checks the actual pre-seeded staff token.
- Backups of every changed file (source + harnesses) are in
  `~/workspace/.audit-backup/wave1/` (mirrored relative paths).

## Full regression on the exact new dist (index-C5IE8YRr.js, 2026-12-01 13:17–13:40 UTC)

| Check | Result |
|---|---|
| `npx tsc -b` | exit 0, clean |
| `npm test` (Vitest) | **579/579 PASS** (24 files; 533 baseline + 46 new) |
| Wave 1 probe (all 18 legs) | **17/17 PASS, 0 failed** (1 info leg: A3-01-dir direction note) |
| modes-check | 25/25 PASS |
| milestone-c-check | 33/33 PASS |
| milestone-d-probe | 19/19 PASS |
| milestone-e-check | 34/34 PASS |
| milestone-f-check | 37/37 PASS |
| flip-rotate-pixel-diff | 35/35 PASS |
| import-integrity-check | 16/16 PASS |
| remediation-check | 26/26 PASS |
| phase2-remediation-check | 33/33 PASS (after the P2-AUD10 contract update above) |
| cache-eviction-check | 7/7 PASS |

Notes:
- The first regression attempt self-deadlocked (outer `flock` around the script + inner
  `flock` per check — the inner waits 1800 s for a lock its parent holds). It was killed;
  the chain was re-run with per-check locking only. No check result was affected.
- The cache-eviction run inside that first chain died mid-run (output ends at slice 178/260,
  cause not established, no OOM recorded); the standalone re-run passed 7/7 cleanly.
- The intermediate dist `index-vfgojMde.js` (md5 `9a24d6ab…`) passed the probe 13/18 with the
  4 failures analysed as 2 probe bugs + 1 banner-wording issue (all fixed, see above);
  the final dist re-ran the probe 17/17.

## What remains for later waves

- B-16 (Windows installer) is still the only open item from the audit chain blocking a release
  decision; the user is building it himself on his Windows machine.
- Still NOT verified: user GPU-machine render, live PACS/backend gateway, Docker deployment,
  CSP in a running server, memory at scale, real clinical series. Gate 7 NOT_VERIFIED, Gate 8 FAIL.
- The Linux AppImage still bundles the pre-redesign dist and needs re-packing from the new dist.
- `final-look-screenshots.mjs` / `patient-shot.mjs` / the independent-audit probes still
  pre-seed a stored base URL for launches and will break the same way modes-check did; they
  are outside the required regression set and were left untouched — update them the same way
  (dist copy + config.json) when they are next run.
- ZIP v8 is superseded by this dist; no new ZIP was packaged or uploaded in this wave.
