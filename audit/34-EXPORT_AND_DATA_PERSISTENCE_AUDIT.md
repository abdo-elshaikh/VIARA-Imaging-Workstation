# 34 — Export and Data Persistence Audit (W3, Phase 14)

**Workstream:** W3. **Auditor:** independent. **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5 `81e952c233c0cc0323137fa7de9a6034`
(verified unchanged before/after). **Date:** 2026-12-01.
**Scope:** Phase 14 — import/export/persistence workflows, data lifecycle.
Audit only; nothing was changed.

## 0. Verdict

**What exists is honest; what does not exist is (mostly) honestly absent.**
The two real exports — **PNG** (current viewport, rendered from rescaled pixels
through the current VOI, with derivation metadata and a `NON-DIAGNOSTIC —
derived image` footer) and **JSON** (annotations/segments/registrations per
study, with UIDs and RLE masks) — both work as documented, both were reproduced
by this auditor end to end, and both carry correct references. Persistence
(IndexedDB preferred, localStorage fallback, in-memory last resort) survives
reload, merges on import, and surfaces save failures instead of losing data
silently. **DICOM SEG, DICOM SR, Secondary Capture, Presentation States, and
Key Object Selection exports do not exist** — and, to the project's credit, none
is claimed: the code and docs state plainly that JSON is the export and a SEG
file is never faked. The one export defect found is real: **the PNG export
ignores the active flip/rotate** — the exported image is pixel-identical to the
unflipped export (finding A3-01, P1). The one workflow gap is real: **there is
no user-driven QIDO→WADO open** — the DICOMweb search results cannot be opened
(finding A3-02, P2). There is **no anonymisation feature at all** — nothing in
the product claims anonymisation, so nothing over-claims it, but any export
leaves the site carrying full DICOM UIDs (and, in the panel, patient name/ID).

## 1. Export inventory — exists vs honestly absent

| Export | Exists? | Evidence |
|---|---|---|
| PNG (current viewport) | **Yes** | Reproduced: download, 615×376 for a 256 px image (footer widened, AUD-15), dark footer, metadata + label. Empty viewport refused (button disabled). |
| JSON (annotations / segments / registrations) | **Yes** | Reproduced: 4,330-byte export for a threshold segment; RLE mask with 4169 ones; study/series UIDs; re-import restores. |
| DICOM SEG | **No — honestly absent** | No writer; docs + code state JSON is the export; a SEG is never faked. |
| DICOM SR (Structured Report) | **No — honestly absent** | No code, no UI, no claim. |
| DICOM Secondary Capture | **No — honestly absent** | The PNG is a plain PNG file, not a DICOM object; it is never labelled as DICOM. |
| DICOM Presentation States | **No — honestly absent** | No code, no UI, no claim. Display state (WW/WL, flip/rotate) is not exportable as a DICOM object. |
| Key Object Selection (KOS) | **No — honestly absent** | Key images exist as bookmarks in the viewer and persist in JSON, but no KOS document is produced. |
| STOW-RS upload / DICOM print | **No — honestly absent** | Out of scope; no claim. |

## 2. PNG export — reproduced and inspected

**How it works (code, `App.tsx handleExportPng` + `lib/export.ts`):** the current
image is re-loaded via `imageLoader.loadImage`, its already-rescaled (HU) pixels
are mapped through the current VOI (`mapPixelToDisplay`, with invert) onto a 2D
canvas — **never a WebGL readback**. A 120 px footer carries the derivation
metadata (Study/Series/SOP UID, Window Width/Center, Exported date) and the
exact label `NON-DIAGNOSTIC — derived image`. The footer canvas is widened to
the longest metadata line (AUD-15 fix). An empty viewport is refused
(`canExport(hasImage)`; the button is disabled with the label shown).

**Reproduced by this auditor (probes v2/v3/v5, F-check 37/37 re-run):**
- Download enabled only with an image loaded; disabled on an empty viewport.
- Exported PNG 615×184 (64 px image + footer) / 615×376 (256 px image + footer);
  footer mean brightness 37.2–46.2 (dark #111111 band, white text).
- Panel shows the metadata table (Study/Series/SOP UID, WW/WL, Exported) and
  the exact label.
- Audit `export` event recorded.

**Defect — finding A3-01 (P1): PNG export ignores flip/rotate.**
Reproduction (probe v4/v5, this dist): import the CT phantom; export PNG
(baseline); click **Flip H**; export again; click **Rotate +90°**; export again.
Decode all three PNGs with a stdlib-only decoder (`png_diff.py`) and compare the
image region (0,0,256,256):
- baseline vs flipped: **total absolute difference 0 over 196,608 channels,
  max channel difference 0** — pixel-identical.
- baseline vs rotated: **total absolute difference 0** — pixel-identical.
(The footer regions differ only by the export timestamp, as expected.)
Root cause (code): `handleExportPng` writes `pixelData` through the VOI and
invert only; the active slot's flip/rotation presentation is never applied to
the canvas. The on-screen image flips/rotates (flip-rotate pixel-diff 35/35 in
the suite), but the exported file does not — so an exported image can contradict
the view it was taken from, including laterality. Proposed correction: apply the
active display transform (flip H/V, rotation) to the export canvas (or refuse
export while a transform is active with an explicit message, and label the
export with the transform applied). Regression test: export after Flip H and
assert the image region differs from baseline (and matches a horizontally
mirrored reference).

**Other PNG notes (verified, not defects):**
- The export is the **native image at native resolution**, not the viewport
  render: zoom/pan are not reflected (by design — it exports the image, not a
  screenshot). The footer does not record zoom/pan/flip/rotation state, so a
  reader cannot tell the export's display context beyond WW/WL.
- The footer carries UIDs but **no patient name/ID** — good (the panel's
  metadata table does show Patient ID/Name, but that table is UI, not the file).
- The filename is `viara-export-<SOP UID>.png` — SOP UID in a filename is
  identifying metadata leaving the site; acceptable for a derived-image export,
  but worth noting in a data-handling review.
- The PNG carries no embedded derivation metadata (no tEXt chunk) — the
  provenance exists only as burned-in footer pixels. If the footer is cropped,
  the provenance is gone. (P3 — finding A3-13.)

## 3. JSON export / import — reproduced

**How it works:** `Export JSON` downloads `{version: 1, exportedAt, studies: […]
}` where each study record carries studyInstanceUID, measurements (with patient
points, calibrated flag, unit), keyImages, segments (RLE mask + stats +
method/thresholds), and registrations (landmarks + transform + FoR).
Import (`handleImportFile`) validates wholesale (schema version + UIDs); a
malformed file is rejected with an explicit error and imports nothing; valid
records merge by study UID (union by id, imported record wins on conflict).

**Reproduced by this auditor:**
- Export after threshold segmentation: 4,330 bytes; contains the RLE segment
  (4169 ones), study/series UIDs, `maskEncoding: 'rle'`; contains **no**
  `SegmentSequence` and no patient name/ID fields (the persistence record
  carries no patientName/patientID fields at all — verified by grep of
  `persistence.ts`).
- C-check re-run 33/33: export JSON contains the 50.0 mm distance; delete it;
  import JSON restores it.
- E-check re-run 34/34: export JSON contains the segment (RLE, 4169 ones)
  and the registration transform.

**Lifecycle notes:**
- Source-data immutability: the JSON export never touches the source DICOM
  files; it exports **derived** records only. The original files are never
  modified, replaced, or re-written by the viewer (no code path writes DICOM).
- A JSON export is **not** a clinical record: it has no author, no
  verification status, no DICOM UIDs for the export itself, and no signature.
  Nothing in the UI claims otherwise.
- **Upgrade path:** schema version is 1 and old v1 records without segment/
  registration fields still load (defaults `[]`); a present-but-malformed
  segment/registration field is rejected, never silently dropped (unit-tested).
  No v2 schema exists, so no upgrade test is possible — recorded, not a defect.

## 4. Persistence — reproduced and inspected

**Storage:** `lib/persistence.ts` (1,235 lines). Backend resolution:
IndexedDB (preferred, one object store, one entry per study UID) →
localStorage fallback (`viara.viewer.persistence.v1:` prefix) → in-memory.
Study keys are DICOM UIDs; the audit log lives under the `viara.*` namespace
and is skipped by `loadAll()` (the Milestone C defect-3 fix). Saves are
debounced (`SAVE_DEBOUNCE_MS`) and skipped entirely in patient mode
(zero persistence verified — modes-check 25/25 re-run, `idb=absent lsKeys=[]`).

**Reproduced by this auditor:**
- Measurements persist across reload (C-check: 50.0 mm distance, Point A
  label, key image, calibrated badge all restored).
- Segments + registration persist across reload (E-check; W3 probe v3
  re-verified the threshold segment — note: W3's own v3 reload check was
  inconclusive by truncation of the panel text, so the E-check 34/34 result
  is the cited evidence, not the W3 probe).
- Save failure is surfaced: `App.tsx` wraps the debounced save in try/catch
  and sets a `Could not save annotations: …` persistence error (code
  inspection; the banner path exists).
- IndexedDB failure mid-flight falls back to localStorage **once** for that
  write (`persistence.ts saveStudy`), then the store stays on localStorage.
  A second failure throws and is surfaced by the App banner above.

**Not verified (no harness exists — finding A3-11, P3):**
- **Storage exhaustion in a browser:** the fallback chain is unit-tested in
  shape only (a failing adapter is injected in `persistence.test.ts`); no
  test drives a real quota failure, and no test fills storage until IndexedDB
  **and** localStorage both fail.
- **Interrupted save:** no test kills the tab mid-save or interrupts the
  debounced write; the debounce window itself (a save pending when the tab
  closes) is untested — a measurement made < debounce interval before tab
  close may never be written, with no warning. (The debounce interval value
  and the close-behaviour are not asserted anywhere.)
- **Restart/upgrade:** no upgrade test exists (schema is v1 throughout).

## 5. Import lifecycle (for the data-lifecycle record)

Reproduced by this auditor and by the remediation harness (26/26 re-run):
- **Merge (B-02, CONFIRMED-FIXED):** second import preserves earlier studies
  (2 study cards; viewport stays on the current study).
- **Duplicate SOP (B-03):** re-import warns visibly
  (`duplicate files (same SOP Instance UID already imported): IM-0001.dcm
  (1.2.826.…)`) and imports once.
- **Conflicting PatientID (B-13):** refused with both identities named
  (`conflict on StudyInstanceUID …: study already imported as PatientID
  VIARA-PHANTOM-001, this file claims PatientID VIARA-PHANTOM-999. The
  conflicting file was refused — it was not merged into the study.`) and adds
  no study (still 2).
- **Corrupt / no-PixelData (B-06/B-07):** refused with explicit errors under
  `Some files could not be imported:` and never become studies.
- **Multiframe (AUD-09, PARTIAL):** imports as one image (frame 1 only) with
  the explicit note; frames 2..N unreachable. The note is unconditional static
  text next to the import controls (shown even when no multiframe file was
  imported), and the code comment claiming "ParsedDicom carries no frame count
  today" is stale — `dicom.ts` now parses `numberOfFrames`.

## 6. Anonymisation

**There is no anonymisation feature.** `anonym` occurs 0 times in
`apps/viewer/src/`. No UI, no code, no doc claims anonymisation, and no export
is described as anonymised — so there is **no over-claim to correct**. What
leaves the machine in each export:
- PNG footer: Study/Series/SOP UID, WW/WL, export date. No patient name/ID.
- JSON export: Study/Series/SOP UIDs, measurements, segments, registrations.
  No patient name/ID fields exist in the record.
- PNG filename: SOP UID.
UIDs are identifying in the DICOM sense (they are globally unique and linkable
to the source PACS), so neither export is anonymous; both are merely
name-free. Any future anonymisation claim would need UID remapping, date
shifting, and removal of burned-in annotations — none of which exists today.
Recorded as a scope note, not a defect: the product never claims anonymisation.

## 7. Audit trail

Audit events (`study-opened`, `measurement-saved/deleted`, `key-image-added/
removed`, `export`, `import`, `error`) carry ISO timestamp + study UID, user id
null (none invented). Reproduced in the C-check re-run (study-opened and
measurement-saved present in the log). Audit detail is redacted best-effort
(`redactAuditDetail` — labelled/JWT/Bearer secrets); the standing rule remains:
do not paste credentials into annotations. The audit log is stored under
`viara.audit.log` (localStorage) and is skipped by the persistence loader
(Milestone C defect-3 fix, verified by the C-check reload tests).

## 8. Findings (new — see audit/findings/w3.csv)

| ID | Sev | Finding |
|---|---|---|
| A3-01 | P1 | PNG export ignores flip/rotate: exported image region pixel-identical to the unflipped export (diff 0 over 196,608 channels, after both Flip H and Rotate +90°). |
| A3-02 | P2 | No user-driven QIDO→WADO open: DICOMweb search results have no Open/Retrieve control, and a staff launch does not auto-fetch (patient launch only). |
| A3-13 | P3 | PNG provenance exists only as burned-in footer pixels (no embedded tEXt metadata); cropping the footer removes all derivation metadata. |
| A3-11 | P3 | No storage-exhaustion / interrupted-save / debounce-window test (see audit/38 §6). |

## 9. Not verified (and why)

- Real quota exhaustion / interrupted save in a browser (no harness; unit
  shape only).
- The debounce-window data-loss case (measurement made just before tab close).
- DICOMweb retrieval of a study selected from search results (no such UI path
  exists — A3-02 — so there is nothing to verify beyond its absence).
- Live PACS / real VIARA gateway export or retrieval (mock server only).
- Behaviour on a storage backend that is disabled entirely (in-memory fallback
  is unit-tested, never observed in a browser).
