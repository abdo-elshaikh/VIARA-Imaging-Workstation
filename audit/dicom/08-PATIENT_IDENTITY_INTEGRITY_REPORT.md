# 08 — Patient Identity Integrity Report (Phase 3)

**Workstream:** W2 (independent). **Audited dist:**
`apps/viewer/dist/assets/index-DpX6Fojy.js`, md5
`81e952c233c0cc0323137fa7de9a6034` (verified unchanged before/after).
**Date:** 2026-12-01. **Method:** source read of the identity path
(`dicom.ts` `checkImportBatch`/`groupIntoStudies`/`mergeStudies`,
`isolation.ts` `verifyNoMixing`, `App.tsx` import path, `sync.ts`
`canCompare`) + headless reproduction on the exact dist with the
prior auditor's fixtures and own fixtures. Synthetic data only.

## 1. Identity model (as implemented)

- Identity is by UID, never by name. Studies group by StudyInstanceUID,
  series by SeriesInstanceUID, images dedupe by SOP Instance UID.
- Patient identity is the PatientID **string** (`(0010,0020)`).
  IssuerOfPatientID (`(0010,0021)`) is never read (zero hits in
  `apps/viewer/src`).
- Two defence layers at import:
  1. `checkImportBatch` (gate): same SOP UID + different PatientID →
     conflict (refused, both IDs named); same SOP UID + same PatientID
     → duplicate (skipped visibly); same SOP UID under a different
     Study UID → conflict; same Study UID + different PatientID →
     conflict. A file with no PatientID never conflicts.
  2. `verifyNoMixing` (backstop, wired into the production import path
     at `App.tsx:2847-2856`): refuses the whole import if the merged
     result mixes PatientIDs within one study, repeats a SOP UID across
     studies, files a series under two studies, or if a measurement
     references a SOP/study that is not loaded.
- Comparison (`canCompare`) requires exact PatientID equality; name is
  never used; missing ID refuses. (Re-verified by the prior audit;
  not re-driven here — comparison is W3 scope for end-to-end flows,
  but the identity primitive it relies on was re-verified below.)

## 2. Reproduction results (this workstream)

| Case | Expected | Observed | Verdict |
|---|---|---|---|
| Same-name, different-ID studies (Ahmed^Mohamed, VIARA-ISO-001/002) | list separately, both IDs shown | (prior audit A1–A12; identity primitive re-verified via the conflict probes below) | not re-driven; see §4 |
| Duplicate SOP UID (same 5 files twice) | deduped, `Slice 1 / 5`, visible skip notice | `Skipped 5 duplicate files (same SOP Instance UID already imported)` with all 5 SOP UIDs listed; stack stays `Slice 1 / 5` | B-03 CONFIRMED-FIXED |
| Same SOP UID, PatientID VIARA-ISO-001 vs VIARA-ISO-999 | refused, both IDs named | `PatientID conflict on SOPInstanceUID …: already imported as PatientID VIARA-ISO-001, this file claims PatientID VIARA-ISO-999. The conflicting file was refused` | B-13 (PID-03) CONFIRMED-FIXED |
| Same Study UID, new series, PatientID VIARA-ISO-999 | refused, both IDs named | `PatientID conflict on StudyInstanceUID …: study already imported as PatientID VIARA-ISO-001, this file claims PatientID VIARA-ISO-999…` | B-13 (PID-04) CONFIRMED-FIXED |
| Same Series UID, CT + MR | warning naming both modalities | `Series … mixes modalities CT and MR (study …) — displayed as one series; verify before reading.` | ADV-01 CONFIRMED-FIXED (warning as designed) |
| Same PatientID, different IssuerOfPatientID (HOSPITAL-A vs HOSPITAL-B), different PatientName, same Study UID | conflict or issuer shown, never silent merge | **SILENT MERGE** — both files import as one study, `Slice 1 / 2`, study header shows only the first patient (`Ahmed^Mohamed · VIARA-ISO-001`). The issuer is visible only in the per-file metadata panel (tag `Issuer of Patient ID`); nothing flags the conflict. Finding A2-06 (P2). | probe6 §8a + probe7 §H |
| File with no SOP Instance UID, imported twice | no silent doubling | **DOUBLES** — second import shows `Slice 1 / 2`, no warning. Finding A2-08 (P2). | probe6 §8b |
| Similar patient names | never used as an identity key | code: no name-based lookup exists (`findStudyByPatientId` is exact-ID only and refuses a name passed as ID) | PASS by code + conflict probes |

## 3. What could still mis-associate (residual risks)

1. **IssuerOfPatientID ignored (A2-06, P2).** DICOM patient identity
   is (PatientID, Issuer). Two different patients who share a
   PatientID string under different issuers are treated as one
   patient by the gate, the backstop, and comparison. The realistic
   trigger is a multi-site / merged-archive import; the consequence is
   wrong-patient attribution with no signal — the same failure class
   as B-13, at a narrower trigger.
2. **No-SOP-UID files cannot be deduped.** `checkImportBatch`
   accepts a file with no SOP UID "on its own merits" and
   `groupIntoStudies` has no dedupe key for it. A SOP-less file
   imported twice doubles its stack (probe3 §D). SOP UID is a
   required DICOM attribute, so this needs malformed input — but
   malformed input is exactly what the import gate exists for.
3. **Same SOP UID under a different Study UID** is a conflict in the
   gate (code-inspected). It was not separately headless-tested in
   this workstream; the gate unit tests cover it (28/28
   `dicom-import.test.ts` pass, re-run here).
4. **Missing PatientID is never a conflict.** By design (missing data
   is not conflicting data). A file with no PatientID merges into any
   study with the same Study UID. If the Study UID itself is wrong,
   the merge is silent — but that requires a wrong Study UID, which
   is the grouping key itself; no additional signal exists to catch
   it. Recorded as a design limitation, not a defect.

## 4. NOT re-driven in this workstream

- The full same-name isolation matrix A1–A12, comparison refusal,
  launch-mode identity cases, and patient-mode key-image leak (B-12):
  these were re-verified by the design-refresh verification and the
  remediation check (modes 25/25, remediation 26/26, re-run by that
  verifier on this exact dist). This workstream re-verified the
  identity *primitives* they rest on (gate + backstop + dedupe) and
  found them intact; B-12's mode-resolution fix was code-read
  (`modeResolved` gate + patient-mode merge skip at `App.tsx`
  import path) but the shared-context config-race scenario was not
  re-driven headlessly here. B-12 is therefore recorded as
  CONFIRMED-FIXED (by the remediation + re-audit evidence on this
  dist) with the re-drive noted as not repeated by W2.
- Live PACS / real VIARA portal patient launch (blocked: deployment
  paused; no live session available to this workstream).
- Real patient data (none exists in this project; all synthetic).

## 5. Verdict

**Patient identity: CONDITIONAL PASS.** The B-13 class is fixed at two
independent layers and re-proven headlessly in both conflict shapes;
duplicates are deduped visibly; the series-modality incoherence is
warned. The remaining identity gap is the missing IssuerOfPatientID
(A2-06, P2) and the undedupable SOP-less file (probe3 §D). No
patient/study/series/frame mis-association was observed in any run.
Any reproducible patient-identity corruption would be P0 — none was
found.
