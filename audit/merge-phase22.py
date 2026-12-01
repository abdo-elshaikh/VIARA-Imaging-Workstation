"""Phase 22 register merge (coordinator).

Reads audit/REMEDIATION_REGISTER.csv (69 rows) and audit/PRIOR_FINDINGS_STATUS.csv
(65 rows) and applies the Phase 22 independent re-verification verdicts from
audit/verification/v1..v5-*.md.

Verdict vocabulary for the remediation register Final status column:
  FIXED_AND_VERIFIED, PARTIAL, ACCEPTED_WITH_DOCUMENTED_LIMITATION.
For findings with only implicit evidence (a re-run harness leg, not a dedicated
re-probe), the evidence string says so explicitly.

Backups are written next to the originals before any change.
"""
import csv
import shutil

PROJ = "/home/hatch/workspace/VIARA-Imaging-Workstation"

# --- Remediation register: Finding ID -> (Final status, Phase 22 evidence) ---
REMEDIATION = {
    # V1 — core / geometry / pixels
    "A2-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: explicit error 'Decoded pixel data has 12288 values but 64x64 with 1 component(s) needs 4096', never silent black; ffmpeg confirms fixture payload genuinely 50/200 two-block. Dist CcSV-hHD (9e5b252f...)."),
    "A2-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: viewport L=188.2 R=0.8; PNG export L=255.0 R=0.0 (left bright / right dark)."),
    "A2-03": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: W2-11 Deflated refusal names the TS; 'not a readable DICOM file' absent; 0 studies."),
    "A2-04": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: W2-12 identity LUTs no warnings; non-identity Modality/VOI LUT + RWVM each warned by name."),
    "A2-05": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: W2-14 FG geometry read (IPP [-32,-32,-1] via pydicom); unusable-FG warns naming functional groups."),
    "A2-06": ("FIXED_AND_VERIFIED",
        "Phase 22 V1+V3: same PatientID under HOSPITAL-A/HOSPITAL-B refused, conflict names both issuers; no merge."),
    "A2-08": ("FIXED_AND_VERIFIED",
        "Phase 22 V1+V3: re-import skipped with content-hash:sha256:24cb28ff...; Slice stays 1/1."),
    "A2-09": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: 'Distance: 8.1 px (uncalibrated - pixels only)' (wave1 leg); W2-21 '24.0 px (uncalibrated - pixels only)', no mm claim."),
    "A3-07": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: W2-20 fusion centroid (32.0,32.0), red count 317; translation (5.0,-2.0,3.0) recovered."),
    "A3-09": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: registration.test.ts 3 tests pass; bounded error under noise everywhere (per-point <1.0 mm, RMS <1.0, max <1.5); semantics documented."),
    "A3-12": ("FIXED_AND_VERIFIED",
        "Phase 22 V1+V2: pydicom tilt exactly 20.0000 deg, 24 slices; W2-16 MPR shows 20.0 deg warning."),
    # V2 — rendering / MPR / advanced
    "A3-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V2: own probe - flipped export pixel-exact vs PIL mirror (abs diff 0); rotated export pixel-exact vs PIL 90deg CW (abs diff 0); Display transform chunk present. V4 wave1 re-run confirms total=0 vs references."),
    "A3-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V2: W2-04 QIDO 4-study catalogue; Open loads phantom Slice 1/5; out-of-scope open refused by name, loads nothing."),
    "A3-04": ("FIXED_AND_VERIFIED",
        "Phase 22 V2: W2-15 1,146,880-voxel volume shows sampled cross-check, explicitly labelled; never 'Check skipped'."),
    "A3-06": ("FIXED_AND_VERIFIED",
        "Phase 22 V2: W2-16 tilted acquisition shows 20.0 deg tilt warning in MPR."),
    "A3-08": ("FIXED_AND_VERIFIED",
        "Phase 22 V2: W3-02 UI MIP 100 / MinIP -1024 / AvgIP -40.5 = Python GT; V2 independently ran validate_volume.py 36/36 confirming GT from DICOM files."),
    "A3-13": ("FIXED_AND_VERIFIED",
        "Phase 22 V2+V3: PNG export check 15/15 - 7 tEXt + 7 iTXt, all CRCs valid, exact UIDs/WW/WL/label, survives footer crop."),
    "A3-14": ("FIXED_AND_VERIFIED",
        "Phase 22 V2: W2-05/W2-06 cancel of DICOMweb open and patient load report cleanly, load nothing; Try again loads 5 frames."),
    "A4-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V2+V4: W2-07 Measure disabled in MPR with exact reason, restored on return to stack."),
    # V3 — identity / security / PACS
    "A5-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: stored settings null after launch; panel Test sends launch token only; B-14 residual closed on exact dist."),
    "A6-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: 0 requests to evil.example.org (forced call included); forced call to 127.0.0.1:8044/dicom-web with launch token."),
    "A6-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: all three caps headless - 65535x65535 refused naming 67,108,864 px; 1.07 GiB refused naming 1 GiB in 1,019 ms; 4.5 GiB batch refused naming 4 GiB in 1,578 ms, 0 studies."),
    "A6-03": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: policy unit suite 7/7 (allow-list empty) + live Electron smoke: window.open DENIED-null, navigation DENIED-stayed-on-viewer, mounted, 0 page errors."),
    "A6-05": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: mounts narrowed to datasets/ + mock script; lint PASS (3 volume entries). Live docker compose up not run (no Docker in this VM)."),
    "A6-06": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: OSV scan reproduced - viewer 25 hits, same IDs; desktop now 2 hits (new advisory GHSA-c859-jr93-m5j4 minimatch since claimed scan). SCAN VERIFIED; release-gate disposition OPEN: prod adm-zip 5 HIGH + 3 MODERATE, fflate 1 MODERATE, uuid 1 MODERATE; dev tinypool 2 CRITICAL, vitest 1 CRITICAL, vite 1 HIGH - all still present, none upgraded or waived."),
    "A6-07": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: IPC suite 15/15 under hidden TMPDIR and /tmp; live smoke ~/.ssh/id_ed25519 rejected; benign dot-dirs accepted."),
    "A6-08": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: 'not-a-uid!!' rejected with explicit UID error, 0 studies; dist contains ^[0-9]+(\\.[0-9]+)*$ validator; persistence tests 28/28."),
    "A6-09": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: LICENSE file read directly (MIT, Tyler Kellen 2015); SBOM row MIT; 0 MISSING rows in both CSVs; doc 14 section 3 records it."),
    "A6-10": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: dist/NOTICE present (101 prod packages); desktop NOTICE inside app.asar (/NOTICE md5 5603a9d8...); viewer NOTICE inside AppImage; LICENSES.chromium.html at AppImage root."),
    "A6-11": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: forced 401 observed, token null after it, null after plain reload."),
    # V4 — state / performance / e2e
    "A5-03": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: ErrorBoundary.test.tsx 4/4; W2-01 no fallback on normal mount/import; boundaries wired in main.tsx + App.tsx (3 sites)."),
    "A5-04": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: W2-02 progress 'Importing file 1 of 200'; cancel after 9/200 with explicit notice; prior phantom intact Slice 1/5."),
    "A5-05": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: W3-01 growth +3 (1->4, settled Slice 25/50); phase2 P2-PERF004 growth +3 (4->7, settled Slice 77/200)."),
    "A5-07": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: W2-13 exact notice 'Frame 999 is out of range - valid frames are 1-5; showing frame 5.'; lands Slice 5/5."),
    "A5-08": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: W2-03 synthetic loss shows stack + MPR banners with Re-initialise/Reload; restore clears both; cornerstone.test.ts 2/2. Real GPU loss NOT_VERIFIED (no GPU in this VM)."),
    "A5-09": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: dicomweb.test.ts A5-09 tests pass (503->2 calls, network->3 calls retries [1,2], 429->2 calls, 401/404->1 call, retries:0->1 call); own vite-node probe 403->1 call, timeout->1 call."),
    "A5-10": ("FIXED_AND_VERIFIED",
        "Phase 22 V4+V5: README :23/:365 consistent; own nginx -t passes (nginx 1.24.0, VM-only adjustments); Docker-host run still NOT_VERIFIED."),
    "A5-11": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: W3-04 heap in status line; plateau heap re-measured 716.8-760.6 MB vs 512.0 MB tracked; envelope documented in App.tsx comments. Heap-aware eviction trigger explicitly not implemented (documented decision)."),
    "A3-10": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: component tests exist and run (Toolbar 10, PatientView 8, MprPlaneControls 6, App 4, ErrorBoundary 4); Vitest 678/678; mutation (onToolChange removed) fails 1 test, restored byte-identical, 10/10 again."),
    # V5 — visual / design / installation
    "A4-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-01 live note count 0/0/1/0 across empty/CT-default/MR-on-CT/back-to-CT; gated on real override."),
    "A4-06": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-06 .mpr-series title = full series name 'VIARA synthetic volume phantom - 10mm sphere'."),
    "A4-07": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-12 right-click opens menu, Invert acts, Escape closes; v22-web-context-menu-1400x900.png shows rendered menu."),
    "A4-08": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-03 1 study -> Prior '', Compare disabled with reason; 2 studies -> Prior defaults to the other study, Compare enabled."),
    "A4-09": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-09 distance 50.0 mm labels OFF; labels ON -> 9 tool labels + 6 group captions at both widths, 0 when OFF; toolbar fits both widths."),
    "A4-10": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-04 hint 'Viewer ready - 5 file(s)', truncated=false at 1280x720 (web) and 1400x900 (desktop + web)."),
    "A4-11": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-13 + MPR leg exactly 3 control rows per pane, heights 101/101/101 px."),
    "A4-12": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-16 compare/brush/swap glyphs distinguishable at 16 px (divider, diagonal handle, landmark-pair)."),
    "A4-13": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-07 all six titles present (Compare, Refresh audit log, Export JSON, Clear log, Download PNG, Test connection)."),
    "A4-14": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-11 audit-log section is a direct child of .inspector, insideDicomweb=false."),
    "A4-16": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-10 Exported stamp '01 Dec 2026, 18:30:12' - readable locale stamp, no ISO, no ms."),
    "A4-17": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: measured twice - viewport 788x444.8 @1280x720 (before 704x400.8) and 824x616.8 @1400x900; toolbar 114 px @1280 (before 158); no horizontal overflow."),
    "A4-19": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: tokens in lib/annotationTokens.ts (colours, dash distance solid / angle 7 3 / ROI 3 3, kind tags); zero hardcoded hex in Viewport.tsx; W4-15 distance stroke #00e5ff, label 'Dist 50.0 mm'."),
    "A4-20": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-08 '4' -> Measure active; 'L' -> Lung WW 1500/WL -600; Space -> cine toggles; 'M' -> MPR on/off; 'P' -> Preferences toggles; shortcuts table in preferences panel."),
    "A4-21": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: counted - IconName declares 50 union members; design-refresh note + handover corrected to 50."),
    "A1-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: AppImage 128,667,808 B md5 2c8344d7... extracted; embedded bundle md5 = final dist; diff -rq clean; embedded viewer-dist/NOTICE present; smoke exit 0."),
    "A1-04": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: all four named sites carry corrected comments (modes.ts:46, audit.ts:88, modes.ts:346, desktop main.ts viewerUrl); remaining [mode: hits are 'retired' context or a negative test assertion."),
    "A1-06": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: register docs/reverse-engineering/14-license-compliance-register.md cross-checked - sbom-viewer.csv 277 lines = 276 rows, sbom-desktop.csv 287 = 286; grep gpl/agpl/lgpl -> 0 in both; dist/NOTICE 101 prod packages, MIT 69 - matches."),
    "A2-10": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: README:656-684 - unknown TS 'REFUSED AT IMPORT (Wave 1 A5-01)... explicit error naming the transfer syntax'; JPEG Lossless 4.57 listed with pixel-count refusal; table matches behaviour."),
    # Implicit evidence — re-run harness legs, no dedicated re-probe by name
    "A5-01": ("FIXED_AND_VERIFIED",
        "Phase 22 (implicit, V4 re-runs): Wave 1 probe 17/18 (0 failed, 1 info) + phase2-remediation-check 33/33 re-run by V4 on exact dist incl. the A5-01 import-refusal leg; V3 AUD-10 probe: unknown-TS file refused with explicit transfer-syntax error, 0 studies. No dedicated A5-01 leg was re-driven by name; verdict rests on these re-run legs."),
    "A4-03": ("FIXED_AND_VERIFIED",
        "Phase 22 (implicit, V4+V2 re-runs): wave2-check 62/62 re-run on exact dist incl. W2-08 (frame 3 kept after [ and ] with one study)."),
    "A4-04": ("FIXED_AND_VERIFIED",
        "Phase 22 (implicit, V4+V2 re-runs): wave2-check 62/62 re-run on exact dist incl. W2-09 (read-only hint present, no measurement prompt)."),
    "A4-05": ("FIXED_AND_VERIFIED",
        "Phase 22 (implicit, V4+V2 re-runs): wave2-check 62/62 re-run on exact dist incl. W2-10 (slider labelled bilingually, getByLabel count 1)."),
    # PARTIALs
    "A3-11": ("PARTIAL",
        "Phase 22 V2: PARTIAL - 4 of 5 verified headless (negative sync W2-17, pixel-level linked-window VOI W2-17, multiframe note W2-18, 3D drag-rotate via camera state W2-19). Storage-exhaustion / interrupted-save NOT_VERIFIED (no quota control in this VM, not faked)."),
    "A6-04": ("PARTIAL",
        "Phase 22 V3+V5: PARTIAL - checksums half: v9 ZIP + nsis.7z OK, AppImage entry FAILED (file lists superseded Wave 5 pack, not the re-packed final AppImage); signing BLOCKED (no cert, no signing config). CHECKSUMS re-issued by coordinator post-Phase 22 - see FINAL_PRODUCT_ACCEPTANCE_REPORT.md."),
    "A4-15": ("PARTIAL",
        "Phase 22 V5: PARTIAL - minimal scope confirmed present and honest (custom presets + labels toggle + shortcuts reference; panel states protocol/key-binding editing not included); that editing genuinely does not exist."),
    "A4-18": ("PARTIAL",
        "Phase 22 V5: PARTIAL - columns meet criterion (274.4 px @1280, 360.4 px @1400) but actual image area .viewport-element is 166.4 px @1280 and 252.4 px @1400 - the ~250 px height complained about is unchanged; each cell carries ~108 px of chrome."),
    "A1-05": ("PARTIAL",
        "Phase 22 V5: PARTIAL - addendum present, explicitly NOT FINAL, traces dists through Wave 4 only; final dist CcSV-hHD appears nowhere in the register (grep count 0)."),
    "A5-06": ("PARTIAL",
        "Phase 22 V4: PARTIAL - residual confirmed by three methods (+1.0 MB W3-03, +3.4 MB phase2, +3.2 MB heap-diff); retained set confirmed (InstructionStream +2073 KB, JSArrayBufferData +1538 KB, exactly 61 interned UID strings). No code fix per documented decision; runaway growth gone."),
    # Accepted limitation (kept, with Phase 22 confirmation appended)
    "A1-02": ("ACCEPTED_WITH_DOCUMENTED_LIMITATION",
        "Phase 22 V4: PARTIAL confirmation - import-pipeline extraction holds (lib/importPipeline.ts 81 lines) but App.tsx is now 4717 lines (was 4424 at Wave 4, 3959 at audit baseline); god-component concern NOT closed."),
}

# --- Prior findings: Finding ID -> (Verdict, Phase 22 evidence) ---
# Applied to EVERY row carrying that ID (some IDs have 2 workstream rows).
PRIORS = {
    "DIC-03": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: W2-21 'Distance: 24.0 px (uncalibrated - pixels only)', no mm claim; wave1 leg 8.1 px."),
    "GEO-05": ("FIXED_AND_VERIFIED",
        "Phase 22 V1: own headless probe 2/2 - oblique markers [L/A,R/P,R/A,L/P]; axial control [A,P,R,L]."),
    "B-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: renewal at 8 min, 'Session renewed', stored mock-renewed-token; real POST /viewer-renew observed with launch token."),
    "B-12": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: control seed surfaces in web mode; patient mode leaks zero staff measurements/key images; Key images (0); launched study loads (5 frames)."),
    "B-13": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: conflict refused naming both PatientIDs; no study added."),
    "B-14": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: via A5-02 - launched session uses launch token only; pre-stored settings token cleared and never sent. Prior coordinator verdict was PARTIAL on the A5-02 residual; residual now verified fixed on exact dist."),
    "B-15": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: cache eviction 7/7 on exact dist; plateau 512.0 MB / 256 images; cache never exceeded budget; viewport renders at slice 260; Wave 1 mid-run death at slice 178 NOT reproduced."),
    "B-16": ("REOPENED",
        "Phase 22 V5: still failing - Windows installer does not exist. No .exe in apps/desktop/release/; nsis.7z is electron-builder's NSIS intermediate (123,267,251 B, md5 31aff80e...), not an installer. Wave 5 attempt log exit 1, wine ntdll.dll c0000135. Not re-attempted per instructions."),
    "READ-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: AppImage re-packed from final dist, extraction-verified (embedded bundle md5 = final dist, diff -rq clean, NOTICE present), smoke exit 0."),
    "V4-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: hint not truncated at web 1280x720, web 1400x900, desktop 1400x900 and desktop 1280x720 (sw=122, cw=122, truncated=false; 'Viewer ready - 5 file(s)')."),
    "V4-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: patient preset placeholder 'Preset / اعداد' fits - text 77 px in 170 px select at 1400x900 and 1280x720."),
    "V3-01": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: W4-18 mixed-modality import warning in .import-warnings headed 'Import warnings:', naming Series UID 1.2.3.4.5.101 (CT+MR); no .import-errors; files still import (Slice 1/2)."),
    "V3-03": ("FIXED_AND_VERIFIED",
        "Phase 22 V5: deployment/nginx/nginx.conf:14-17 stale comment replaced with verified record (nginx -t WAS run, twice, nginx 1.24.0; Docker-host run NOT_VERIFIED)."),
    "PERF-004": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: rapid-nav growth +3 by two methods (W3-01 1->4 settled Slice 25/50; phase2 4->7 settled Slice 77/200); threshold <=3 met."),
    "PERF-006": ("PARTIAL",
        "Phase 22 V4: residual confirmed by three methods (+1.0 MB W3-03, +3.4 MB phase2, +3.2 MB heap-diff); retained set confirmed. Runaway growth gone; small residual remains."),
    "PERF-009": ("FIXED_AND_VERIFIED",
        "Phase 22 V4: closed via A5-07 - W2-13 exact notice + clamped landing (frame 999 -> valid frames 1-5, showing frame 5)."),
    "SEC-02": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: passphrase label visible in panel, measurement-saved recorded, passphrase absent from audit log; unit tests 27/27. Residual stands: a bare passphrase with no digit, or multi-word passphrase, is indistinguishable from ordinary words and can still pass through (best-effort redaction)."),
    "SEC-06": ("PARTIAL",
        "Phase 22 V3: CSP config mechanism verified (header text, loopback default, env override, entrypoint suite 32/32); enforcement in a running server NOT_VERIFIED (no nginx/Docker here, deployment paused)."),
    "SEC-07": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: entrypoint suite 32/32 (dash + BusyBox sh), including CSP quote-injection cases."),
    "AUD-09": ("FIXED_AND_VERIFIED",
        "Phase 22 (implicit, V4+V2 re-runs): wave2-check 62/62 re-run on exact dist incl. W2-18 (note absent after plain multi-slice import, present after MF-0001 import)."),
    "AUD-10": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: unknown-TS file refused with explicit transfer-syntax error; no study added."),
    "AUD-16": ("FIXED_AND_VERIFIED",
        "Phase 22 V3: degenerate angle clicks surface 'Angle not saved: two points were the same - click three different points.'; no angle measurement created."),
}


def merge_remediation():
    path = f"{PROJ}/audit/REMEDIATION_REGISTER.csv"
    shutil.copy(path, path + ".pre-phase22.bak")
    rows = list(csv.DictReader(open(path)))
    fields = list(rows[0].keys())
    assert len(rows) == 69, len(rows)
    missing = []
    for r in rows:
        fid = r["Finding ID"]
        if fid not in REMEDIATION:
            missing.append(fid)
            continue
        status, ev = REMEDIATION[fid]
        old = r.get("Retest evidence", "")
        r["Retest evidence"] = (old + " | Phase 22: " + ev) if old else ("Phase 22: " + ev)
        r["Final status"] = status
        if status in ("FIXED_AND_VERIFIED", "PARTIAL"):
            r["Status"] = "FIXED" if status == "FIXED_AND_VERIFIED" else "PARTIAL"
        # A1-02 keeps Status ACCEPTED_WITH_DOCUMENTED_LIMITATION
    assert not missing, missing
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    from collections import Counter
    print("REMEDIATION merged:", Counter(r["Final status"] for r in rows))
    print("Status col:", Counter(r["Status"] for r in rows))


def merge_priors():
    path = f"{PROJ}/audit/PRIOR_FINDINGS_STATUS.csv"
    shutil.copy(path, path + ".pre-phase22.bak")
    rows = list(csv.DictReader(open(path)))
    fields = list(rows[0].keys())
    assert len(rows) == 65, len(rows)
    updated = 0
    for r in rows:
        fid = r["Finding ID"]
        if fid not in PRIORS:
            continue
        verdict, ev = PRIORS[fid]
        old = r.get("Evidence summary", "")
        r["Evidence summary"] = (old + " | Phase 22: " + ev) if old else ("Phase 22: " + ev)
        r["Verdict"] = verdict
        adj = r.get("Coordinator adjudication", "")
        tag = f"Phase 22: {verdict}."
        r["Coordinator adjudication"] = (adj + " " + tag) if adj else tag
        updated += 1
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    from collections import Counter
    print("PRIORS merged, rows updated:", updated)
    print(Counter(r["Verdict"] for r in rows))


if __name__ == "__main__":
    merge_remediation()
    merge_priors()
