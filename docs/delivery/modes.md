# VIARA Imaging Workstation — Viewer modes (M1 + M5)

**Status:** DECLARED 2026-12-01 — this document is the authority for the
mode system. The capability matrix below was written **before** the
implementation (`apps/viewer/src/lib/modes.ts`) and its tests
(`apps/viewer/src/lib/modes.test.ts`); the code and tests must match
this document, not the other way round. If they ever disagree, this
document wins and the code is wrong.

**Scope of this workstream (M1 + M5):** the mode *system* — mode
parsing/resolution, the capability matrix as data, the permission
guard, and the audit-mode helper — as pure functions in
`lib/modes.ts`. **No UI was changed here.** App integration (reading
the mode at mount, gating the toolbar/panels, stamping audit events,
disabling persistence in patient mode) is the coordinator's job; the
exact insertion points are in §6 below. No component was edited, no
mode-specific UI was built, and no i18n system was invented (see §5).

**Status of the viewer overall:** ENGINEERING_PROTOTYPE, NOT_READY for
clinical use (Milestones A–H handover, `docs/delivery/handover.md`).
Nothing in this document changes that. No diagnostic claim is made for
any mode.

---

## 1. Mode definitions

There are exactly three modes. The shared core — Cornerstone engine,
geometry, DICOMweb client, measurements, persistence — is one codebase
(`apps/viewer/src/lib/`); modes differ in shell, features, and
permissions, never in duplicated engines.

| Mode | Name (UI label) | Who it is for | In one line |
|---|---|---|---|
| `web` | VIARA Web Viewer | Staff opening a study from VIARA in a browser | The full browser viewer. |
| `desktop` | VIARA Desktop Workstation | Radiologists on an advanced workstation | The full workstation. |
| `patient` | VIARA Patient Viewer | Patients and referring doctors | A simplified, read-only viewer. |

### 1.1 `web` — VIARA Web Viewer

The full viewer as built in Milestones A–H: local file/folder import,
multi-viewport layouts, measurements and ROI annotations, MPR/3D,
segmentation, registration, comparison, hanging protocols, persistence,
DICOMweb browsing, PNG export. This is the default mode: any unknown,
missing, or invalid mode selection resolves to `web` (see §3).

### 1.2 `desktop` — VIARA Desktop Workstation

The full workstation for radiologists. **In this workstream `desktop`
has exactly the same capability row as `web`.** That is deliberate and
honest, not an oversight: there is no desktop shell in this codebase
yet (no Electron/Tauri/native packaging, no installer — see handover
§4 item 17), so any claimed desktop-only capability today would be
invented. `web` and `desktop` currently differ only in deployment /
shell (a later workstream) and in the mode label shown in the UI. The
matrix is data (`MODE_CAPABILITIES` in `lib/modes.ts`), so a future
workstream can diverge the two rows by editing one row — no guard code
has to change. Expected future divergences (NOT claimed now): native
file-system access, multi-window / multi-monitor layouts, installer and
upgrade behaviour.

### 1.3 `patient` — VIARA Patient Viewer

A simplified, **read-only** viewer for patients and referring doctors.
The patient views their own launched study: scroll through slices,
adjust window/level, zoom/pan, play cine, and view the key-image
list and report panel — both currently show their honest empty
states, because no key-image sharing path and no report source exist
yet (PAR-04/PAR-05, §2). They cannot measure, annotate, segment, register,
compare, open MPR/3D, browse DICOMweb, import files, export PNG, change
settings, or save anything. Nothing the patient does persists after the
tab closes. A patient study still arrives only through the VIARA launch
contract (fragment token, 600 s, study-scoped — `lib/launch.ts`); the
mode does not widen launch scope, and launch scope enforcement
(`isStudyInScope`) applies in every mode.

---

## 2. Capability matrix (DECLARED — code and tests must match)

Capabilities are the 17 feature switches below. Each capability has a
precise meaning; the meaning is part of the declaration, because a
guard is only as honest as the definition it guards.

| Capability | Meaning | `web` | `desktop` | `patient` |
|---|---|---|---|---|
| `viewNavigate` | Scroll slices, change frame, switch study/series, prev/next study | ✅ | ✅ | ✅ |
| `windowLevel` | Window width/centre (drag, numeric inputs, presets), invert, rotate/flip | ✅ | ✅ | ✅ |
| `zoomPan` | Zoom and pan the active viewport | ✅ | ✅ | ✅ |
| `keyImages` | View the key-image list and jump to a bookmarked frame (read-only use) | ✅ | ✅ | ◐ * |
| `reportView` | View the radiology report alongside the images | ❌ | ❌ | ◐ * |
| `measure` | Distance / angle / point / text measurements | ✅ | ✅ | ❌ |
| `roiAnnotate` | Ellipse / rectangle ROI with HU stats, and any annotation write | ✅ | ✅ | ❌ |
| `segment` | Threshold / region-grow / brush segmentation | ✅ | ✅ | ❌ |
| `register` | Rigid registration, landmarks, fusion | ✅ | ✅ | ❌ |
| `compare` | Current-vs-prior comparison, linked scroll/window | ✅ | ✅ | ❌ |
| `hangingProtocols` | Modality hanging protocols and the protocol picker | ✅ | ✅ | ❌ |
| `mpr3d` | MPR reformats, crosshairs, projections, 3D volume render | ✅ | ✅ | ❌ |
| `cine` | Play / pause frame playback, speed, frame slider | ✅ | ✅ | ✅ |
| `persistence` | Save measurements / key images / segments / registrations across reloads; JSON export/import of saved data | ✅ | ✅ | ❌ |
| `dicomwebBrowse` | DICOMweb settings panel (base URL + token) and QIDO-RS study search | ✅ | ✅ | ❌ |
| `pngExport` | PNG export of the current viewport | ✅ | ✅ | ❌ |
| `localFileImport` | Import DICOM files / folders from the local machine (picker, drag-and-drop) | ✅ | ✅ | ❌ |
| `settings` | Viewer settings panels (DICOMweb settings) | ✅ | ✅ | ❌ |

Patient-mode summary: **6 allowed** (`viewNavigate`, `windowLevel`,
`zoomPan`, `keyImages`, `reportView`, `cine`), **11 refused**. In particular the
patient mode does **NOT** have: `measure`, `roiAnnotate`, `segment`,
`register`, `compare`, `mpr3d`, `persistence`, `dicomwebBrowse`,
`pngExport`, `localFileImport` — plus `hangingProtocols` and `settings`.

> **◐ = PARTIAL (PAR-04/PAR-05, corrected 2026-12-01):** the
> capability is guard-allowed and its panel/list exists, but its
> **content source does not exist yet** — the panel always shows its
> honest empty state. `keyImages`: no key image can ever reach
> patient mode (persistence load is skipped by design and there is
> no DICOMweb key-image/KOS sharing path), so the list is
> structurally empty in every patient session. `reportView`: no
> report source exists anywhere (no DICOMweb SR fetch, no VIARA
> report endpoint, `reportText` is always `null`), so the panel
> always shows "The report is not available here yet". Neither is
> a full ✅ until its source is built; the UI text says so instead
> of implying content is on its way. The guard counts (`6 allowed`)
> are unchanged — they count allowed *actions*, and viewing an
> (empty) list/panel is allowed.

### 2.1 Notes on individual capabilities

- **`keyImages` (patient: ◐ PARTIAL) is view-only.** Creating or deleting a
  key image is a write. In patient mode the bookmark button and the
  MeasurementPanel are not rendered (see §6), so creation never reaches
  the guard; `guardAction('patient', 'keyImages')` allows the
  *viewing* side (list + jump). If a future UI ever exposes bookmark
  creation separately from viewing, that action must get its own guard
  call — do not widen this capability to cover writes.
  PAR-05 (corrected 2026-12-01): the list is **structurally empty**
  in every patient session — persistence load is skipped by design
  (B-12) and no key-image sharing path exists (no KOS fetch, no
  launch-carried key images), so the radiologist's key images never
  reach the patient. The honest status is ◐, not ✅, until that
  sharing path is built; the empty-state label says "none were
  shared with this view".
- **`reportView` (patient: ◐ PARTIAL, web/desktop: ❌) — built ONLY as the
  PatientView report panel (Three-mode phase, M4).** The patient
  shell shows report text shared by the centre, or an honest "not
  available here yet" — report content is never fabricated. Web and
  desktop have no report panel yet, so the guard refuses it there
  with an explicit "not built yet" reason. (Changed 2026-12-01
  during three-mode integration: the matrix previously had
  `reportView` false in every mode because no panel existed; the
  PatientView panel is that build, so only the patient row flipped.)
  PAR-04 (corrected 2026-12-01): the panel exists but **no report
  source exists anywhere** — no DICOMweb SR fetch, no VIARA report
  endpoint, `reportText` is always `null` in App.tsx — so the honest
  fallback shows every time. The honest status is ◐, not ✅, until
  a real report source is wired.
- **`hangingProtocols` (patient: ❌).** A protocol only arranges
  display, but applying one on study selection can switch a CT study
  into MPR mode (`applyProtocolForStudy` in `App.tsx`), which patient
  mode must never show. In patient mode the coordinator must not call
  `applyProtocolForStudy` and must not render the protocol picker; the
  patient layout stays 1×1 stack (see §6).
- **`persistence` (patient: ❌) covers annotation data only.**
  Measurements, key images, segments, and registrations are not saved,
  and JSON export/import of saved data is not offered. The audit log
  is *not* part of this capability: a patient viewing a study is still
  audited (`study-opened` events) through the existing `recordAudit`
  path (see §4). The persistence gate in App is the annotation save
  effect only.
- **`settings` (patient: ❌) is the DICOMweb settings panel**
  (`DicomWebSettings.tsx`: base URL + bearer token entry). A patient
  must never be able to re-point the viewer at another PACS or enter a
  token. The viewer's DICOMweb base URL in patient mode comes only
  from the launch / runtime config, never from patient input.
- **`localFileImport` (patient: ❌).** The patient's study arrives via
  the VIARA launch only. The header "Import files" / "Import folder"
  buttons and drag-and-drop import are disabled/hidden in patient
  mode; an import attempt is refused by the guard with a reason, never
  silently ignored.
- **`windowLevel` includes invert / rotate / flip.** Those are
  view-only display transforms of the current image, not annotations,
  so they stay available to patients.

### 2.2 What is explicitly NOT in each mode

- **Patient mode does NOT have:** any measurement or annotation tool;
  ROI statistics; segmentation or registration panels; comparison view
  or linked scroll/window; MPR or 3D; hanging-protocol picker or
  protocol-driven layout changes; DICOMweb browsing or settings; PNG
  export; local file/folder import; any persistence (nothing is saved,
  nothing survives reload). It DOES have a report view (PatientView
  panel — shared report text or an honest "not available yet").
- **Web and desktop modes do NOT have (yet):** a report view
  (`reportView` is ❌ for both — see §2.1); a desktop shell, installer,
  or native capabilities for `desktop` (§1.2); any diagnostic or
  regulatory claim in any mode.
- **No mode has:** AI, PET SUV, mammography, DICOM SEG/SR export,
  STOW-RS upload, DICOM print, DIMSE, deformable registration (all
  out of scope per the handover).

---

## 3. How the mode is selected

Precedence, highest first (declared here; implemented by
`resolveMode` in `lib/modes.ts`):

1. **URL query parameter `?mode=`** — e.g. `viewer/?mode=patient`.
   Read from `window.location.search` at mount. This is a *query*
   parameter, not a fragment parameter: the launch token lives in the
   fragment (`#viaraToken=…`) and must never be confused with mode
   selection. The mode parameter is not a credential and is not
   redacted from logs.
2. **Runtime config `public/config.json`, field `viewerMode`** —
   e.g. `{ "viewerMode": "patient" }`. The deployment renders
   `config.json` next to `index.html` (see `deployment/nginx/`).
3. **Build default** — `web`, unless a build is produced with a
   different default (the build default is a plain value passed to
   `resolveMode`, not a Vite `import.meta.env` bake-in; per-deployment
   values belong in `config.json`, not in the build).
4. **Fallback `web`** when all three are absent or invalid.

Rules:

- `parseMode(raw)` normalises: trims surrounding whitespace, lowercases,
  and accepts exactly `web`, `desktop`, or `patient`. Anything else —
  unknown strings, empty strings, numbers, objects, `null`,
  `undefined` — resolves to `web` when used on its own.
- Inside `resolveMode`, an invalid value at one level is treated as
  "not specified" and falls through to the next level; `web` is only
  the final fallback. A typo'd `?mode=patiant` therefore does not lock
  the viewer to `web` when `config.json` says `patient` — it falls
  through to the config value. This is deliberate: the URL is the most
  convenient override, not a trap.
- The mode is resolved **once, at mount**, and does not change during
  the session. There is no in-app mode switcher in this workstream.
  Changing the mode means relaunching with a different `?mode=` or
  redeploying with a different `config.json`.
- The resolved mode is **not** derived from the launch token, the study,
  or the user identity. The launch contract (`lib/launch.ts`) carries
  no mode and no user identity; do not invent one from the token.

### 3.1 Wiring — RESOLVED by the coordinator (2026-12-01)

The two gaps below were found while writing this document and have
since been wired; they are kept here as the record of what changed:

1. **`loadRuntimeConfig` is now called.** The App mount effect
   calls `loadRuntimeConfig()` (two-step mode resolution: URL
   first, then the config). The runtime-config level of the
   precedence chain is **live**.
2. **`RuntimeConfig` now has a `viewerMode` field**
   (`viewerMode?: string`, validated: trimmed, lowercased,
   accepted only when `web`/`desktop`/`patient`, otherwise
   dropped). `public/config.json` carries `"viewerMode": "web"`;
   `deployment/nginx/config.json.template` +
   `40-viara-config.sh` render it from the `VIEWER_MODE` env var
   (validated, defaults to `web`); `deployment/.env.example`
   documents it. Verified by execution: patient → `"patient"`,
   bogus → `"web"`, default → `"web"`, valid JSON in all cases.

`config.json` mode selection works. The remaining honest gap is
§4: `AuditEvent` still has no `mode` field — stamping is via the
`[mode:<mode>]` detail prefix until a later schema change.

---

## 4. How audit events carry the mode

- `lib/modes.ts` exports `auditModeField(mode)`, which returns the
  mode string itself (`'web'`, `'desktop'`, or `'patient'`). That
  string is what gets stamped on audit events.
- **Honest limitation:** `AuditEvent` in `lib/audit.ts` has **no
  `mode` field** today (its fields are `id`, `timestamp`, `type`,
  `studyInstanceUID`, `detail`, `userId`), and `recordAuditEvent` /
  `createAuditEvent` take no mode parameter. This workstream was not
  permitted to edit `audit.ts`, so no schema change was made here.
- **Interim stamping (what the coordinator does now):** prefix the
  event `detail` with `[mode:<mode>] ` at the single `recordAudit`
  wrapper in `App.tsx` (see §6c), e.g.
  `[mode:patient] Opened study: 5 image(s) imported.` The mode string
  comes from `auditModeField(mode)`; the prefix format is fixed here
  so log readers can grep it. Detail redaction (`redactAuditDetail`)
  is unaffected — the prefix contains no credential.
- **Proper fix (later workstream):** add an optional `mode?: ViewerMode`
  field to `AuditEvent` and a matching parameter to `createAuditEvent`
  / `recordAuditEvent`, and migrate the prefix into the field. Until
  then, the detail prefix is the audit record of the mode — do not
  claim a structured mode field exists.
- Every audit event recorded after mount carries the mode, including
  `study-opened` in patient mode (viewing is audited even though
  nothing persists) and `error` events for guard refusals that reach
  the audit log (see §6b — a refused action should be visible, not
  silent, when it is user-initiated).

---

## 5. Mode label in the UI (built by the coordinator, 2026-12-01)

The label now exists: the App header (`<header
className="topbar">` in `App.tsx`, next to the existing `MVP —
NOT FOR DIAGNOSTIC USE` badge) renders a `.mode-label` from
`MODE_LABELS` and the root carries `data-mode`. Verified by
modes-check M-a/M-b/M-f.

- `web` → **"VIARA Web Viewer"**
- `desktop` → **"VIARA Desktop Workstation"**
- `patient` → **"VIARA Patient Viewer"**

Display names are data in `lib/modes.ts` (`MODE_LABELS`), so the
coordinator renders the label from the resolved mode rather than
hard-coding strings in JSX. The label is always visible, in every
mode — a patient must be able to see they are in the simplified
viewer, and staff must be able to see which mode they are in. The
existing header already carries a bilingual subtitle
(`عارض الصور — VIARA`); the mode label itself is English in this
workstream.

**i18n — stated plainly:** the app currently has **no i18n system**.
All UI strings are hard-coded English (with the one Arabic subtitle in
the header). Patient-mode bilingual (Arabic/English) labels were
built by workstream 3 as hard-coded bilingual strings in
`PatientView.tsx` (no translation framework or locale switcher);
the rest of the app remains English-only.

---

## 6. Integration notes for the coordinator

> **Status 2026-12-01 — DONE.** The coordinator wired everything
> in this section into `App.tsx` / `main.tsx` / `index.css` /
> `lib/runtimeConfig.ts` / `public/config.json` /
> `deployment/nginx/`, plus three items the notes did not foresee:
> (a) the PatientView scope-refusal branch was changed to render
> the refusal as a banner inside the main shell (the early return
> hid the shell labels and attempt surface the modes-check
> expects); (b) a patient launch auto-fetch was added
> (`lib/launchFetch.ts` — the patient had no image-loading path
> at all); (c) the desktop bridge consumer was added
> (`lib/desktopBridge.ts` + File-menu subscription + desktop-only
> open button). Also fixed during integration: a zero-height
> patient viewport (CSS) and the patient `reportView` flip
> (PatientView IS the report panel). Evidence:
> `artifacts/validation/modes-evidence-note.md`; modes-check
> **25/25 PASS**. The notes below are kept as the record of what
> was followed.

*Read from `apps/viewer/src/App.tsx` (3,124 lines) on 2026-12-01. This
workstream created `lib/modes.ts` / `lib/modes.test.ts` only and edited
nothing in `App.tsx` or any component. The notes below cite the actual
function/component names found in `App.tsx` so the wiring is
mechanical.*

### (a) Reading the mode at mount

- Add a `const [mode, setMode] = useState<ViewerMode>('web')` next to
  the other mount state (`ready`, `launch`, `launchError` — the
  `useState` block at the top of `App()`), and a `modeRef` mirroring
  it if any stable callback needs the mode without re-subscribing
  (same pattern as `launchRef` / `studiesRef`).
- In the existing mount effect that parses the launch (the `useEffect`
  with empty deps that calls `hasLaunchParams` / `parseLaunch` /
  `settleLaunchAttempt`), or a new mount effect directly after it:
  read the URL parameter with
  `new URLSearchParams(window.location.search).get('mode')`, then call
  `resolveMode({ urlParam, runtimeConfig, buildDefault: 'web' })`.
- **Runtime config is async — two-step resolve.** `loadRuntimeConfig()`
  returns a promise, so the mount path must resolve the mode in two
  steps, and must not block Cornerstone init on it:
  1. Synchronously at mount, resolve with `runtimeConfig: null` —
     `resolveMode({ urlParam, runtimeConfig: null, buildDefault: 'web' })`
     — so a `?mode=` URL override applies immediately.
  2. Then `void loadRuntimeConfig().then((cfg) => setMode(resolveMode({ urlParam, runtimeConfig: cfg, buildDefault: 'web' })))`.
     If the URL param was valid it still wins (precedence is inside
     `resolveMode`); if it was absent/invalid, the config value now
     applies. `loadRuntimeConfig` never throws (returns `{}` on any
     failure), so a missing `config.json` simply leaves the step-1
     value in place.
- **Prerequisite (see §3.1):** before step 2 can do anything, add
  `viewerMode?: string` to `RuntimeConfig` and validate it in
  `loadRuntimeConfig` (`lib/runtimeConfig.ts`), and add the
  `viewerMode` field to the deployment's `config.json` template
  (`deployment/nginx/config.json.template`) and to
  `apps/viewer/public/config.json` if a default is wanted. Until then,
  step 2 is a no-op and the effective selection is URL → build
  default — say so in the wiring commit, do not claim otherwise.
- Render the mode label from `MODE_LABELS[mode]` in the
  `<header className="topbar">` (next to the `MVP — NOT FOR DIAGNOSTIC USE`
  badge), and pass `mode` down where §6b needs it.

### (b) Gating the toolbar / panels

Gate with `guardAction(mode, action)` / `MODE_CAPABILITIES[mode][action]`
at the App level (the panels themselves take no mode prop today — do
not add per-component mode props; hide or disable from App). Every
refused user-initiated action gets the guard's `reason` shown in the
UI (banner or disabled-button `title`/`reason`), never a silent
no-op. Concrete points, all in the `return (...)` JSX of `App()`:

- **Header import buttons** (`<header className="topbar">` — the
  `Import files` / `Import folder` buttons driving `fileInputRef` /
  `folderInputRef` + `importFiles`): in patient mode, disable both
  (guard `localFileImport`; reason as `title`) or hide them. Also
  disable drag-and-drop import on the `<div className="main">`
  (`onDrop` → `collectFromDataTransfer` → `importFiles`): when the
  mode is patient, `onDrop` must refuse via the guard instead of
  importing. Local import is the primary path in web/desktop and is
  unchanged there.
- **`Toolbar`** (`<Toolbar … />`, props include `activeTool`,
  `onToolChange`, `onClearMeasurements`, `protocolId`, `protocols`,
  `onProtocolChange`, `viewMode`, `onViewModeChange`, `mprAvailable`):
  in patient mode, force the active tool to a view-only tool
  (`'windowlevel'` — the `activeTool` state, type `ActiveTool` from
  `components/Viewport`); never let `setActiveTool` select a measure /
  angle / ROI / point / text tool (guard `measure` /
  `roiAnnotate`). Hide or disable the MPR toggle (`onViewModeChange`,
  guard `mpr3d`; `mprAvailable` is already `activeImages.length >= 2`
  — patient mode must also require `mpr3d` allowed) and the protocol
  picker (`protocolId` / `protocols` / `onProtocolChange`, guard
  `hangingProtocols`). `onClearMeasurements` is a no-op in patient
  mode (there are no measurements to clear). WW/WL, presets, invert,
  rotate/flip, zoom/pan, layout switcher, and cine controls stay.
- **`MeasurementPanel`** (`<MeasurementPanel … />` — props include
  `onBookmarkCurrentFrame`, `onExport`, `onImport`,
  `onClearStudy`, `persistenceStatus`, `persistenceBackend`): do not
  render in patient mode (guard `measure` / `persistence` / `keyImages`
  writes). Its bookmark, export/import, and per-study-clear actions
  must be unreachable, not merely hidden behind a tab — patient mode
  has no panel that calls them.
- **`SegmentationPanel`** (`<SegmentationPanel … />` — props
  `onThresholdSegment`, `onRegionGrow`, `onNewEmptySegment`,
  `onBrushArm`): do not render in patient mode (guard `segment`).
  Note `onBrushArm` also calls `setRegArming('idle')` — that coupling
  is irrelevant once the panel is unmounted.
- **`RegistrationPanel`** (`<RegistrationPanel … />` — props
  `onAddPair`, `onCompute`, `onToggleFusion`, `onClearRegistration`):
  do not render in patient mode (guard `register`).
- **Comparison picker** (the `Compare studies` block in the sidebar,
  `handleStartComparison` / `handlePriorDropSeries` via `canCompare`):
  do not render in patient mode (guard `compare`). `ComparisonView`
  itself must never mount in patient mode; `compareMode` must stay
  `false`.
- **`MprView`** (rendered when `viewMode === 'mpr' && activeImages.length >= 2`):
  in patient mode `viewMode` must stay `'stack'` — the MPR branch must
  be unreachable (guard `mpr3d`). Do not rely on the toolbar toggle
  alone; guard `handleViewModeChange` too.
- **`ExportPanel`** (`<ExportPanel … />` — `onDownload={() => void handleExportPng()}`,
  `disabled={!canExport(activeImages.length > 0)}`): do not render in
  patient mode (guard `pngExport`). `handleExportPng` itself should
  also refuse via the guard as defence-in-depth, since `canExport` in
  `lib/export.ts` only checks that an image is loaded.
- **`DicomWebSettings`** (`<DicomWebSettings />` in the inspector):
  do not render in patient mode (guard `dicomwebBrowse` /
  `settings`). This also removes the manual token entry surface for
  patients; the launched token path (`lib/launch.ts`) is unaffected.
- **Viewport tools (defence in depth):** App owns `activeTool` and
  passes it to the `Viewport` slots via `stackGrid`; gating
  `setActiveTool` in App is the primary control. If a future change
  lets a viewport change tools itself, that path must consult the same
  guard — a viewport must never be able to re-enable a refused tool
  on its own.
- **Guard refusals are visible.** Where a control is disabled rather
  than hidden (e.g. header import buttons), show the guard's `reason`
  as the control's `title` and, for an attempted action (e.g. a drop
  in patient mode), as a banner in the style of the existing
  `scopeRefusal` / `mprRefusal` banners. A refused action that the
  user initiated should also be audited as an `error` event where it
  is meaningful (same pattern as the `assignSeriesToSlot` scope
  refusal) — do not audit every disabled button render, only attempted
  actions.

### (c) Stamping mode on audit events

- `App.tsx` has exactly one audit funnel: the `recordAudit`
  `useCallback` (declared just before `assignSeriesToSlot`, with the
  comment "C4 — record one audit event"), which calls
  `recordAuditEvent(resolveAuditStore().adapter, type, studyInstanceUID, detail, getLaunchUserId())`.
  All App audit calls go through it (measurement saved/deleted,
  key-image added/removed, export, import, study-opened for
  comparison, scope refusals, launch failures — the launch-failure call
  in the mount effect calls `recordAuditEvent` directly; route it
  through the same prefix or prefix it inline).
- Change `recordAudit` (and the one direct `recordAuditEvent` call in
  the launch mount effect) to prefix the detail:
  `` `[mode:${auditModeField(mode)}] ${detail}` ``. Import
  `auditModeField` from `./lib/modes`. The mode comes from the mount
  state in §6a; `recordAudit` must read the current mode (add `mode`
  to its dependency array, same as the existing `useCallback` pattern).
- Do not put the token, or anything derived from it, in the prefix or
  the detail — the mode string is the only addition. `redactAuditDetail`
  in `lib/audit.ts` runs inside `recordAuditEvent` as before.
- When the `AuditEvent` schema later gains a real `mode` field (see
  §4), move the prefix into that field and delete the prefix from
  `recordAudit` in the same change — do not leave both.

### (d) Disabling persistence in patient mode

- The save effect is the `useEffect` guarded by
  `persistenceLoadedRef.current` that debounces `SAVE_DEBOUNCE_MS`
  (500 ms) and calls `store.saveStudy(record)` for every record from
  `groupStateForPersistence(studies, measurements, keyImages, segments, registrations)`.
  Add an early return at its top: `if (mode === 'patient') return;`
  (equivalently `if (!MODE_CAPABILITIES[mode].persistence) return;` —
  prefer the capability check so the gate follows the matrix if the
  matrix ever changes). No save must fire in patient mode, including
  the debounced trailing save after a mode change — clearing the timer
  on the early return is already handled by the effect's cleanup
  (`return () => window.clearTimeout(timer)`).
- The mount *load* effect (the `useEffect` that calls
  `store.loadAll()` into `persistedRef` and merges records in
  `importFiles` / the late-load merge) is read-only and may stay as-is:
  a patient session has no saved records of its own to load, and
  loading cannot create data. If the coordinator prefers a hard
  separation, skipping the load in patient mode is also correct — but
  it is optional, not required. What is required is that no write
  happens: `saveStudy`, `handleExport` (JSON export in
  `MeasurementPanel`), `handleImportFile`, and `handleClearStudyData`
  must all be unreachable in patient mode (they are, once the panel is
  unmounted per §6b — verify by testing, do not assume).
- Closing a study in patient mode (`handleCloseStudy` → `closeStudy`
  in `lib/cleanup.ts`) already removes that study's measurements and
  cache entries; it must also discard the launch token when the last
  in-scope study closes (existing behaviour — unchanged). Since
  patient mode never writes persistence, there is no stored record for
  a closed patient study to resurrect on re-import.
- **Test after wiring:** in patient mode, import nothing, open the
  launched study, scroll / change WW/WL / play cine, close the tab,
  relaunch — no measurement, key image, segment, or registration may
  appear, and the IndexedDB `viara-viewer` database must contain no
  record for the patient study. (IndexedDB check is a manual
  verification step for the coordinator; no automated check for it
  exists in this workstream.)

---

## 7. What was verified in this workstream (and what was not)

- **Verified:** `npx vitest run` in `apps/viewer` — full suite passes
  (394 pre-existing + the new `modes.test.ts` tests; exact counts in
  the workstream report). `npx tsc -b` passes. `modes.ts` imports
  nothing from React or Cornerstone (pure functions only — checkable
  by reading its import block: it has none). The matrix in §2 matches
  `MODE_CAPABILITIES` and the tests assert every cell for all three
  modes.
- **Not verified (not this workstream's job):** any browser render of
  a mode (no UI was built, so there is nothing to render yet); the
  `config.json` `viewerMode` level end-to-end (see §3.1 — the plumbing
  does not exist yet); audit stamping in a running app (the
  `recordAudit` change is coordinator work, §6c); persistence
  disabled in a running patient session (§6d — manual check listed
  there). The headless checks (C/D/E/F) were not re-run — this
  workstream adds no viewport, engine, or rendering code, and the
  full Vitest suite plus `tsc` is the applicable gate.
- **Coordinator update 2026-12-01:** all of the above is now
  verified — modes-check **25/25 PASS** (browser renders of all
  three modes, incl. real patient-launch pixels and runtime
  no-persistence proof), `config.json` `viewerMode` wired and
  tested end-to-end (§3.1), audit stamping live
  (`[mode:<mode>]` prefix), C/D/E/F re-run green on the final
  dist (31/31, 19/19, 34/34, 37/37). See
  `artifacts/validation/modes-evidence-note.md`.
- **Constraints honoured:** `vite.config.ts`, `package.json`, the
  `events@3.3.0` alias, and `base: './'` were not touched; nothing
  under `references/VIARA-RCMS/` was run, built, or imported; no AI /
  PET / mammography / diagnostic claim was added; `App.tsx` and all
  existing components are untouched by this workstream.
