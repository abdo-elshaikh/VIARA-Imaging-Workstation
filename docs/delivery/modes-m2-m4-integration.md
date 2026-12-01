# Three-mode phase, workstream 3 — M2 + M4 integration note (coordinator)

Date: 2026-12-01. Author: workstream 3 subagent. Status: components written,
unit-tested, NOT yet wired into App.tsx / main.tsx. Nothing in this
workstream edits App.tsx, main.tsx, or any existing component/lib file.

## Files created

| File | What it does |
|---|---|
| `apps/viewer/src/lib/entryTiming.ts` (+ `entryTiming.test.ts`, 4 tests) | M2 timing: module-init `performance.now()`, `recordMount()`, `recordFirstPaint()`, `getEntryTiming()`, `publishEntryTiming()` → `window.__viaraEntryTiming` (timing numbers only, no patient data). |
| `apps/viewer/src/components/EntryState.tsx` | M2 entry states: `loading` ("Loading study…" + UID, no spinner), `error` (all 5 launch codes with plain-language title + guidance), `empty` ("Import DICOM files or launch from VIARA"). Presentational only. |
| `apps/viewer/src/lib/patientScope.ts` (+ `patientScope.test.ts`, 10 tests) | M4 pure helpers: `validatePatientScope` (no-launch / multi-study-scope / out-of-scope), `patientGuard` + `normalizeGuardResult`, `ViewerMode` / `ModeGuardFn` types. |
| `apps/viewer/src/components/PatientView.tsx` | M4 patient shell: bilingual AR/EN labels, navigate + WW/WL + zoom/pan + key images (in-memory only) + report view. No measurement/segmentation/registration/comparison/export controls. One measure *attempt surface* (see below). No persistence calls anywhere. |
| `tests/headless/modes-check.mjs` | Headless Playwright check (24 checks as extended by the coordinator 2026-12-01: M-f desktop mode, M-g patient launch auto-fetch + real-pixel probe; was 12 at handover). FAILS clearly until wired; see below. NOT yet run green (see "Verification status"). |

## Wiring checklist (App.tsx / main.tsx — coordinator only)

1. **main.tsx**: `import './lib/entryTiming'` FIRST (before App), then
   `recordFirstPaint()` after `createRoot(...).render(...)`.
2. **App.tsx mount effect** (where `ready` is set): call `recordMount()`
   once on first ready, then `publishEntryTiming()`.
3. **Mode flag**: resolve `mode` from `?mode=patient` (default `'web'`)
   with `resolveMode({ urlParam })` from lib/modes.ts, render
   `data-mode={mode}` on the app root and a `.mode-label` element
   with the `MODE_LABELS` text ("VIARA Web Viewer" /
   "VIARA Desktop Workstation" / "VIARA Patient Viewer").
   The modes check asserts these exact selectors/texts.
4. **EntryState** (App.tsx sidebar, ~line 2743): replace/augment the
   `launchError` banner with `<EntryState status="error" …/>`; render
   `status="loading"` while a launched study is importing;
   `status="empty"` when nothing is loaded/launched. Keep the existing
   `launchedStudyNotLoaded` banner — it is a different state.
5. **PatientView** (mode === `'patient'` only, INSTEAD of the web shell):
   pass `launch`, `studyUID`, frame/VOI/tool callbacks, in-memory
   `keyImages` (view-only — NO bookmark button exists by design),
   `reportText`, and `guardAction` from lib/modes.ts; pass the single
   patient viewport as `children`. The active tool must be one of
   `'windowlevel' | 'zoom' | 'pan'`. Also flip patient `reportView` to
   `true` in `MODE_CAPABILITIES` when wiring (see "API alignment").
6. **Persistence bypass (required)**: while mode === `'patient'`, skip
   the C1 debounced save effect and do not merge persisted records for
   the patient study. Patient key images live in session state only
   and are dropped on close. If the save effect cannot be skipped, do
   not wire PatientView until it can be.
7. **CSS**: new classNames (`patient-view`, `patient-btn`,
   `patient-btn-large`, `patient-refusal`, `patient-toolbar`,
   `patient-viewport`, `patient-key-images`, `patient-report`,
   `entry-state`) need rules in `index.css` with large touch targets
   (min-height 48px). Headless visibility does not depend on this CSS.

## API alignment — lib/modes.ts (verified, no mismatch outstanding)

Workstream 1's `lib/modes.ts` landed while this workstream was in
progress and was verified against on 2026-12-01 (38 tests in
`modes.test.ts`). This workstream imports the real API — no local
mirror remains:

- `ViewerMode`, `ModeCapabilities`, `ModeAction`, `guardAction`,
  `resolveMode`, `MODE_LABELS` (`web: 'VIARA Web Viewer'`,
  `patient: 'VIARA Patient Viewer'`) all come from `./modes`.
  The modes check asserts `.mode-label` with `includes('Web Viewer')`
  / `includes('Patient Viewer')`, which the exact labels satisfy.
- `patientScope.toModeAction` maps PatientView's UI action names to
  capability keys (measure/angle/point/text → `measure`,
  roi/annotate → `roiAnnotate`, export → `pngExport`, rest 1:1);
  `patientGuard` delegates to the real `guardAction`.
- Two deliberate divergences from the modes.ts matrix, both
  documented in `PatientView.tsx` / `patientScope.ts` headers:
  1. **Key images are view-only**: PatientView renders NO bookmark
     button (modes.ts: bookmark creation is a write, not covered by
     the patient `keyImages` capability).
  2. **Report view**: modes.ts has `reportView: false` in every mode
     because no report panel existed when it was written; PatientView
     (M4) IS that panel, so its Report button does not consult the
     guard. The coordinator / modes owner should flip patient
     `reportView` to `true` when PatientView is wired, or the guard's
     "no report panel exists yet" reason goes stale.
  3. **Cine** is allowed in the patient row but is not in the M4
     allowed list, so this shell has no cine control (allowed is not
     required).

## Design decisions the coordinator should know

- **Measure attempt surface**: PatientView renders ONE button labelled
  "قياس / Measure (غير متاح … / not available …)". It never arms a
  measurement tool — it only calls the guard and shows the refusal.
  This is what makes the guard observable by a real user attempt and
  by the headless check. There is no segment / register / compare /
  export button of any kind.
- **Guard fail-closed**: if a guard ever *allows* a restricted action
  in patient mode, PatientView still refuses and says so — a guard
  that allows measurement in patient mode is a misconfiguration.
- **No spinner**: the loading state has no spinner by design (a spinner
  implies measurable progress; there is none).
- **Report**: `reportText` shown when provided; otherwise an honest
  "not available here yet" message. Report content is never fabricated.
- **No AI/PET/mammo/diagnostic claims**: none added anywhere.

## modes-check design (tests/headless/modes-check.mjs)

Serves `dist/` on :4173 (python http.server, fuser preflight) plus the
mock DICOMweb server on :8043 (unscoped, serves the synthetic CT
phantom), Playwright headless Chromium, same harness pattern as
milestone-c-check.mjs. 25 checks as extended by the coordinator
2026-12-01: M-a default mount is `web` + mode label; M-d entry timing
present with numeric fields (reports ms); M-b `?mode=patient` mounts
patient mode, bilingual shell labels present, no
segmentation/registration/comparison/export controls, measure attempt
surface exists → guard refusal visible → no `.measure-readout`
created; M-c multi-study `?mode=patient` launch refused with scope
refusal visible and no viewport loaded; M-e malformed launch shows the
EntryState error (`malformed-study-uid`); M-f `?mode=desktop` mounts
desktop mode + label; M-g single-study patient launch auto-fetches
over DICOMweb (5 frames, 1 viewport, no load error, Next to frames 2
and 3, real HU-76 marker pixels on the middle slice via
`png_markers_bright.py`, nothing persisted for the patient study);
M-0 zero page/console/failed-request errors. Every wiring-dependent
check carries an explicit "NOT WIRED" actual-value message naming the
missing piece, so a failure points at the exact integration step.

## Verification status

- `npx tsc -b` and `npx vitest run` run after creating the files —
  see the workstream report for the result. Final count at handover:
  **446/446 PASS** (20 files) = 394 pre-existing + 38 from workstream
  1's `modes.test.ts` (landed during this workstream) + 14 new here
  (4 `entryTiming`, 10 `patientScope`).
- Coordinator update 2026-12-01: `modes-check.mjs` now runs **25/25
  PASS** on the integrated build (see
  `artifacts/validation/modes-evidence-note.md`). PatientView's
  no-persistence property is verified at runtime by M-g (no IndexedDB
  record, no localStorage keys after a real patient launch), not only
  by grep.
- The launch auto-fetch (`lib/launchFetch.ts`) was added by the
  coordinator after handover — see `modes-evidence-note.md` §M4 and
  the `launchFetch.test.ts` suite (4 tests).
