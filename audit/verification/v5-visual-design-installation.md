# Phase 22 Workstream V5 — Visual Regression / Design-UX / Installation: Independent Verification

**Verifier:** Phase 22 V5 (did not build the code, did not audit, did not remediate).
**Date:** 2026-12-01 (EET). **Scope:** A4-01, A4-06–A4-21, A1-01, A1-04, A1-05, A1-06, A2-10, A5-10,
V4-01, V4-02, V3-01, V3-03, READ-01, B-16 (29 findings).
**Verdict counts:** FIXED_AND_VERIFIED **25** · PARTIAL **3** · REOPENED **1** · NOT_REPRODUCIBLE **0** · NOT_VERIFIED **0**.

## 0. Gate: final dist identity — PASS, verification proceeded

| File | Expected md5 | Observed md5 |
|---|---|---|
| `apps/viewer/dist/assets/index-CcSV-hHD.js` | `9e5b252fa7f0212a7f2cf33402992e58` | `9e5b252fa7f0212a7f2cf33402992e58` ✓ |
| `apps/viewer/dist/assets/index-C-u6QcJy.css` | `880f93baef5d295fca3f0b2bab5cce46` | `880f93baef5d295fca3f0b2bab5cce46` ✓ |

Command: `md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css`.
All work below is on this exact dist. No code changes, no rebuilds, no uploads, no live-server changes.

## 1. Method and headline numbers

- **wave4-check re-run (own execution, under the shared headless lock):**
  `flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave4-check.mjs` →
  **WAVE4_RESULT PASS (59/59)**, zero page errors, zero non-VR-warning console errors.
  Exact leg values reproduced, including viewport `788×444.8` @1280×720 and `824×616.8` @1400×900,
  toolbar `114 px` @1280 / `122 px` @1400, distance `50.0 mm`, labels `9` + captions `6` ON / `0` OFF,
  MPR panes `3×101 px`, 2×2 columns `274.4` @1280 / `360.4` @1400.
- **Own screenshot suite** (fresh script `~/workspace/.verify-tmp/v22-v5/v22-screenshots.mjs`,
  same harness conventions — python http.server :4173, mock DICOMweb :8043, playwright-core,
  milestone-c marker method for the 50.0 mm distance): **17/18 checks PASS**.
  The one FAIL was my own harness error (see §4, A4-18) and was corrected by an exact-method re-probe;
  it is not a product failure. Zero page errors across all sessions.
- **Pixel diff vs Phase 21 finals** (`tests/headless/pixel_diff.py`, v22 vs p21, same shot):
  0–130 changed pixels out of ~1M (≤0.01%); `desktop-1280x720` and `patient-1280x720` are
  byte-identical (0 changed). **No visual regression.**
- **AppImage:** extracted myself; embedded bundle md5 `9e5b252fa7f0212a7f2cf33402992e58` ✓;
  `diff -rq` embedded `viewer-dist/` vs `apps/viewer/dist/` clean (byte-identical); NOTICE present.
  Smoke on the artifact (`--appimage-extract-and-run`, xvfb): **exit 0, mounted:true, 0 page errors**,
  "Viewer ready", preload bridge present, all 3 IPC abuse probes REJECTED, navigation probes DENIED.
- **ZIP v9:** `unzip -t` clean, 334 files, 3,313,633 bytes, md5 `38f8dcea1737ab08557f62a256acefa6` ✓;
  bundle inside is `index-D8krKyTt.js` md5 `00ade9dd4d3db74df9cfba1d486a7b49`; mount gate on the
  extracted copy **PASS** (mounted, 0 page errors); exactly one `index-*.js` (no old bundle files).
  **Caveat (§5): the ZIP packages the Wave 4 dist, not the final dist — no v10 ZIP exists.**
- **CHECKSUMS-wave5.sha256:** `sha256sum -c` → ZIP **OK**, nsis.7z **OK**, AppImage **FAILED**
  (stale entry — see §5).

## 2. Per-finding re-classification

| ID | Verdict | Evidence (my own reproduction) |
|---|---|---|
| A4-01 | FIXED_AND_VERIFIED | W4-01 live: note count 0 (empty) / 0 (CT default) / 1 (MR on CT study) / 0 (back to CT default). Source `HangingProtocolPicker.tsx`: `{isOverride && (<span className="protocol-override-note">…)}` — gated on a real override. |
| A4-06 | FIXED_AND_VERIFIED | W4-06 live: `.mpr-series` title = `VIARA synthetic volume phantom - 10mm sphere` (full name). Source `MprView.tsx:976`: `title={seriesLabel}`. |
| A4-07 | FIXED_AND_VERIFIED | W4-12 live: right-click opens menu, Invert acts (button active), Escape closes. My `v22-web-context-menu-1400x900.png` shows the menu rendered (VIEWPORT: Invert / Flip H+V / Rotate ±90° / Reset view / Clear measurements; WINDOW PRESET: Brain / Lung / Bone / Abdomen…). |
| A4-08 | FIXED_AND_VERIFIED | W4-03 live: 1 study → Prior value `''`, text `— pick a prior study —`, Compare disabled with reason title; 2 studies → Prior defaults to the other study, Compare enabled. Self-comparison default is gone. |
| A4-09 | FIXED_AND_VERIFIED | W4-09 live: distance stays `50.0 mm` with labels OFF; labels ON → 9 tool labels + 6 group captions at both widths, 0 labels when OFF. Toolbar fits both widths (overflowX=false). `v22-web-labels-on-1400x900.png` shows captions LAYOUT / VIEW / VIEW TOOLS / MEASURE / TRANSFORM / CINE. |
| A4-10 | FIXED_AND_VERIFIED | W4-04 live: hint `Viewer ready · 5 file(s)`, sw=122, cw=122, truncated=false at 1280×720 (web) and 1400×900 (desktop + web). |
| A4-11 | FIXED_AND_VERIFIED | W4-13 + my MPR leg: exactly 3 control rows per pane, heights 101/101/101 px (≤120). `v22-web-mpr-1400x900.png`. |
| A4-12 | FIXED_AND_VERIFIED | W4-16 live: compare icon has centre divider (`M12 5v14`), brush has diagonal handle (`M13.5 14.5L20 6`), swap is landmark-pair glyph (crosses + dashed link). Toolbar icons in `v22-web-1400x900.png` / `v22-web-labels-on-1400x900.png` are distinguishable at 16 px. |
| A4-13 | FIXED_AND_VERIFIED | W4-07 live: all six titles present (Compare, Refresh audit log, Export JSON, Clear log, Download PNG, Test connection). |
| A4-14 | FIXED_AND_VERIFIED | W4-11 live: audit-log section is a direct child of `.inspector`, `insideDicomweb=false`. |
| A4-15 | PARTIAL | Minimal scope confirmed present and honest: custom presets + labels toggle + shortcuts reference. My `v22-web-preferences-1400x900.png` shows the panel text: "Minimal preferences (Wave 4): custom window presets and the toolbar labels toggle, stored on this device only. Protocol editing and key-binding editing are not part of this panel…" and the footer "Key bindings are fixed in this build — there is no binding editor yet." W4-14: custom preset appears, persists across reload. **Residual:** protocol and key-binding editing genuinely do not exist (by design, stated in the panel) — the finding's full ask is not met, so PARTIAL, as recorded in the Wave 6 note. |
| A4-16 | FIXED_AND_VERIFIED | W4-10 live: Exported stamp `01 Dec 2026, 18:30:12` — readable locale stamp, no ISO, no ms. |
| A4-17 | FIXED_AND_VERIFIED | Measured myself, twice: viewport **788×444.8 @1280×720** (claimed 788×444.8; before 704×400.8) and **824×616.8 @1400×900**; toolbar 114 px @1280 (before 158), 122 px @1400; no horizontal overflow. |
| A4-18 | PARTIAL | The Wave 4 criterion holds on its stated metric: `.viewport-column` heights **274.4 px ×4 @1280×720** (≥260) and **360.4 px ×4 @1400×900** (≥300), reproduced by exact-method re-probe. **But the actual rendered image area did not improve at 1400:** `.viewport-element` is **166.4 px @1280** (before ~142–157 inner — marginal gain) and **252.4 px @1400** (before ~255 inner — unchanged). The finding's complaint ("~250 px-tall viewports at 1400×900") is still literally true for the image area; the column metric grew because each cell carries ~108 px of chrome. See §4 for the harness-error note. |
| A4-19 | FIXED_AND_VERIFIED | Tokens live in `apps/viewer/src/lib/annotationTokens.ts` (colours, `ANNOTATION_DASH` distance solid / angle `7 3` / ROI `3 3`, kind tags Dist/Angle/ROI/Pt). `grep` for hardcoded hex in `Viewport.tsx` returns **zero** hits. W4-15 live: distance overlay stroke `#00e5ff`, dash null (solid), label `Dist 50.0 mm`. |
| A4-20 | FIXED_AND_VERIFIED | W4-08 live: `4` → Measure active; `L` → Lung WW 1500 / WL −600; Space → cine toggles; `M` → MPR on/off; `P` → Preferences toggles. Shortcuts table present in the preferences panel (keys 1–9, L, B, Space, M, P, `[`, `]`, Esc — visible in `v22-web-preferences-1400x900.png`). |
| A4-21 | FIXED_AND_VERIFIED | Counted myself: `IconName` declares **50** union members (`grep -oE "^\s*\| '[…]+'" … | wc -l` → 50). `artifacts/validation/design-refresh-evidence-note.md:28` now says "50 icon names (49 distinct glyphs…)" and `docs/delivery/handover.md:601` says "50 icons" — the 45-claim is corrected everywhere I checked. |
| A1-01 | FIXED_AND_VERIFIED | AppImage `128,667,808` bytes, md5 `2c8344d728a69a5d6dec4bddc57c67cc`: extracted with `--appimage-extract`; embedded bundle md5 = final dist md5; `diff -rq` embedded viewer-dist vs `apps/viewer/dist/` clean; embedded `viewer-dist/NOTICE` present; smoke exit 0 (see §1). **Caveat (§5):** `CHECKSUMS-wave5.sha256` still lists the Wave 5 pack (`a5ed8f05…`, 128,663,723 B) — `sha256sum -c` FAILS on the AppImage entry. The artifact is verified; the checksums file is stale. |
| A1-04 | FIXED_AND_VERIFIED | All four named sites now carry the corrected comment: `modes.ts:46` ("older `[mode:<mode>]` detail prefix is retired (AUD-14…)"), `audit.ts:88` (structured `mode` field, "Replaces the old `[mode:<mode>]` detail prefix"), `modes.ts:346` (same, on `auditModeField`), `apps/desktop/src/main.ts` `viewerUrl()` comment (mode flag, launch parser). Remaining `[mode:` hits in src are all "retired" context or a negative test assertion (`audit.test.ts:85` expects no `[mode:` in detail). |
| A1-05 | PARTIAL | Addendum **present and NOT stamped FINAL**: `docs/validation/evidence-register.md:655–704`, header "**Status: ADDENDUM, not FINAL.** … It does NOT re-stamp anything FINAL". It traces dists through Wave 4 (`index-D8krKyTt.js`, md5 `00ade9dd…`, Vitest 667/667, wave4-check 59/59). **Residual: the final dist `index-CcSV-hHD.js` (md5 `9e5b252f…`) appears nowhere in the register** (`grep -c "CcSV-hHD\|9e5b252f"` → 0). The register is accurate but stale for the audited dist. |
| A1-06 | FIXED_AND_VERIFIED | Register exists: `docs/reverse-engineering/14-license-compliance-register.md` (states it is a consolidation, NOT a legal opinion; only claim is no copyleft in the shipped closure). Cross-checked: `audit/security/sbom-viewer.csv` 277 lines = 276 data rows ✓, `sbom-desktop.csv` 287 = 286 ✓ (register's stated counts); `grep -ci "gpl\|agpl\|lgpl"` → **0** in both CSVs; `dist/NOTICE` says 101 production packages, MIT 69 — matches the register. |
| A2-10 | FIXED_AND_VERIFIED | `apps/viewer/README.md:656–684`: unknown transfer syntax is "REFUSED AT IMPORT (Wave 1 A5-01)… explicit error naming the transfer syntax"; JPEG Lossless 4.57 is listed with its pixel-count refusal (Wave 1 A2-01); the only remaining "STILL OPEN" occurrence (line 661) is inside the sentence saying that text "is superseded". Table matches the behaviour the Phase 2 / Wave 1 probes established (I verified the doc text, not re-ran the transfer-syntax probes). |
| A5-10 | FIXED_AND_VERIFIED | The README contradiction is resolved: `deployment/README.md:23` still claims "`nginx -t` on 2026-12-01 (nginx 1.24 in this VM)" and the NOT_VERIFIED bullet (line ~365) now reads "`nginx -t` WAS run and passes (verified 2026-12-01 twice…)". I ran it myself: `/usr/sbin/nginx -t` on the repo config with the documented substitutions (`user nginx;` → `user root;`, include paths pointed at the repo's own `security-headers.conf` and the existing `/tmp/viara-csp/connect-src.conf`) → **"syntax is ok / test is successful"**, nginx 1.24.0. A direct run without substitution fails only on `getpwnam("nginx")` — the `nginx` user account does not exist in this VM (environmental, exactly as the config header documents). Docker-host run (nginx:1.27-alpine) remains NOT_VERIFIED — no Docker in this VM. |
| V4-01 | FIXED_AND_VERIFIED | Hint not truncated: web 1280×720, web 1400×900, desktop 1400×900 and desktop 1280×720 — all `sw=122, cw=122, truncated=false`, text `Viewer ready · 5 file(s)`. |
| V4-02 | FIXED_AND_VERIFIED | Patient preset placeholder `Preset / إعداد`, canvas-measured text width 77 px < select clientWidth 168 px, at both 1400×900 and 1280×720. |
| V3-01 | FIXED_AND_VERIFIED | W4-18 live: mixed-modality import warning in `.import-warnings` headed "Import warnings:", naming Series UID `1.2.3.4.5.101` (CT+MR); no `.import-errors`; files still import (`Slice 1 / 2`). |
| V3-03 | FIXED_AND_VERIFIED | `deployment/nginx/nginx.conf:14–17` stale comment replaced with the verified record (nginx -t WAS run, twice, nginx 1.24.0, VM-only adjustments listed; Docker-host run NOT_VERIFIED). |
| READ-01 | FIXED_AND_VERIFIED | Same evidence as A1-01 (AppImage re-packed from the final dist, extraction-verified by me, smoke exit 0). **Record staleness caveat (§5):** `audit/PRIOR_FINDINGS_STATUS.csv` and the `REMEDIATION_REGISTER.csv` A1-01 row still record the Wave 5 pack (`a5ed8f05…`, bundle D8krKyTt); the current pack (`2c8344d7…`, bundle CcSV-hHD) is recorded in `audit/remediation/wave6-phase21.md:439` and `PROJECT_EXECUTION_STATE.md:268`. |
| B-16 | REOPENED | **Still failing — Windows installer does not exist.** No `.exe` in `apps/desktop/release/` (only AppImage, `viara-desktop-0.1.0-x64.nsis.7z`, `builder-debug.yml`, `linux-unpacked/`). `file` on the nsis.7z: "7-zip archive data, version 0.4" — it is electron-builder's NSIS intermediate, not an installer (123,267,251 bytes, md5 `31aff80edd8c6e293a29535b8937903f`, matches the CHECKSUMS entry that labels it intermediate-only). Wave 5 attempt log `~/workspace/.verify-tmp/wave5/b16-win-installer.log`: **exit 1**, `failedTask=build`, `Error: wine process failed 1`, `wine: failed to load L"\\??\\C:\\windows\\syswow64\\ntdll.dll" error c0000135` (4 occurrences; Wine 9.0, no 32-bit support). Per instructions I did **not** re-attempt the Wine build; the verdict rests on the current on-disk state + the Wave 5 log. |

## 3. Screenshot inventory (all fresh, taken by me on the exact dist)

Into `artifacts/audit/screenshots/verification/` (`v22-*.png`):

| File | What it shows |
|---|---|
| `v22-web-1400x900.png` | Web, 50.0 mm distance drawn, hint untruncated, toolbar fits |
| `v22-web-1280x720.png` | Web 1280 — protocol select clipped (see §6, nit 1) |
| `v22-web-labels-on-1400x900.png` | Labels ON: 9 labels + 6 captions, `Dist 50.0 mm` overlay |
| `v22-web-labels-on-1280x720.png` | Labels ON at 1280 |
| `v22-desktop-1400x900.png` / `v22-desktop-1280x720.png` | Desktop mode, hint untruncated both widths |
| `v22-patient-1400x900.png` / `v22-patient-1280x720.png` | Patient mode; `6 file(s)` counter + slider-row nit (§6) |
| `v22-web-context-menu-1400x900.png` | Context menu open (VIEWPORT + WINDOW PRESET sections) |
| `v22-web-mpr-1400x900.png` | MPR, 3 panes × 3 control rows |
| `v22-web-preferences-1400x900.png` | Preferences panel incl. honest no-editing statement + shortcuts table |

Pixel diff vs the Phase 21 finals (`p21-*.png`): 0–130 changed px / ~1M (≤0.01%); two pairs byte-identical.
**No visual regression.** Wave 4 fixes all still hold visually.

## 4. Method notes and a corrected harness error

- My first screenshot run scored 17/18: the FAIL was `V22 2x2 each viewport >= 240 px tall at 1280x720`
  (measured `.viewport-element`: 390×166.4). That measured the wrong element against the wave4
  threshold. A focused re-probe replicating wave4-check's exact method (click button `2×2` exact,
  measure `.viewport-column`) gives **274.4 px ×4 @1280×720** and **360.4 px ×4 @1400×900** —
  the wave4-check numbers reproduced exactly. The `.viewport-element` values (166.4 / 252.4 px)
  are real measurements, not errors, and they are what motivate the A4-18 PARTIAL: the column
  metric passes, the image area barely improved. (There are 2 `.viewport-element` nodes per
  column — identical geometry — before and after the layout change; I did not investigate why.)
- The patient "6 file(s)" counter: the mock study serves 6 instances (5-slice main series + 1 ROI
  instance), so the counter counts loaded files including the ROI file while the viewport shows
  "Slice 1 / 5". That is the likely cause; I did not change any counting code.
- The protocol-select truncation is invisible to a `scrollWidth > clientWidth` probe (select
  sw==cw==148 at 1280) — it is only visible in the screenshot, where the option text
  `CT — Axial + MPR (2x2)` is clipped to `CT — Axial + MPR (`.

## 5. New documentation inconsistencies found (for the coordinator — not in my verdict scope, but material)

1. **`CHECKSUMS-wave5.sha256` is stale for the AppImage.** It still describes the Wave 5 pack
   (128,663,723 bytes, md5 `a5ed8f05…`, bundle D8krKyTt). The shipped AppImage is the Wave 6
   re-pack (128,667,808 bytes, md5 `2c8344d7…`, bundle CcSV-hHD). Result of my run:
   `sha256sum -c artifacts/validation/CHECKSUMS-wave5.sha256` → AppImage **FAILED**; ZIP **OK**;
   nsis.7z **OK**. The distribution-integrity mechanism therefore fails verification for the
   AppImage as shipped. (The re-pack itself is recorded in `audit/remediation/wave6-phase21.md`
   and `PROJECT_EXECUTION_STATE.md`.)
2. **ZIP v9 packages the Wave 4 dist, not the final dist.** Verified: bundle inside is
   `index-D8krKyTt.js` (md5 `00ade9dd…`); mount gate on the extracted copy PASS, `unzip -t`
   clean, 334 files, one bundle file. It is internally consistent and honestly labelled in its
   own handover ("Wave 4 remediation final dist, Wave 5 packaging"), but there is **no
   verification ZIP of the final dist CcSV-hHD** — no v10 exists.
3. **Upgrade/rollback NOT re-run by me.** It requires building a 0.1.1 scratch AppImage (a
   rebuild, prohibited for this workstream). Wave 5 evidence cited instead: upgrade
   0.1.0 → 0.1.1 PASS, rollback 0.1.1 → 0.1.0 PASS, marker prefs preserved
   (`audit/remediation/wave5-release-delivery.md` §1).

## 6. Phase 21 recorded nits — re-checked (all three still PRESENT)

1. **Protocol select truncated at 1280×720 — PRESENT.** `v22-web-1280x720.png` shows
   `CT — Axial + MPR (` with the `(2x2)` clipped; at 1400×900 the same select shows the full
   `CT — Axial + MPR (2x2)`. The p21 1280 shot shows the identical clip (pixel diff: 42 px).
2. **Patient slider row unbalanced — PRESENT.** `v22-patient-1280x720.png`: the bottom
   `Slice / الشريحة` slider sits right-aligned with an empty left half, and the middle row
   centres `Image 1 of 5 / الصورة 1 من 5` while the WW/WL sliders sit right. Cosmetic.
3. **Patient "6 file(s)" counter for a 5-frame launch — PRESENT.** Both patient shots show the
   topbar hint `Viewer ready · 6 file(s)` while the viewport reads `Slice 1 / 5`. Cause as
   analysed in §4 (6 loaded instances incl. the ROI file). Cosmetic / counting question.

## 7. What remains NOT_VERIFIED (in my scope)

- Upgrade/rollback on the current AppImage (needs a scratch 0.1.1 build — not re-run; Wave 5 evidence cited).
- `nginx -t` on the Docker host (nginx:1.27-alpine, `user nginx;`) — no Docker in this VM; my run is VM-only.
- Windows NSIS installer on a Windows machine (B-16 — user builds it himself); macOS installer not attempted.
- Anything requiring a live PACS, a GPU machine, or real clinical series (outside this workstream's scope).

## 8. Exact commands to reproduce the key verifications

```bash
cd ~/workspace/VIARA-Imaging-Workstation
# dist identity
md5sum apps/viewer/dist/assets/index-CcSV-hHD.js apps/viewer/dist/assets/index-C-u6QcJy.css
# wave4-check (59/59) — serialise via the shared lock
flock -w 1800 ~/workspace/.verify-tmp/headless.lock node tests/headless/wave4-check.mjs
# my screenshots (script in TMPDIR; node_modules symlinked to tests/headless/node_modules)
TMPDIR=~/workspace/.verify-tmp/v22-v5 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node ~/workspace/.verify-tmp/v22-v5/v22-screenshots.mjs
# pixel diff vs Phase 21 finals
python3 tests/headless/pixel_diff.py artifacts/audit/screenshots/final/p21-web-1400x900.png \
  artifacts/audit/screenshots/verification/v22-web-1400x900.png
# AppImage: extract + verify embedded bundle + diff
cp "apps/desktop/release/VIARA Desktop Workstation-0.1.0.AppImage" /tmp/v5-app.AppImage
/tmp/v5-app.AppImage --appimage-extract   # (I used ~/workspace/.verify-tmp/v22-v5/appimage)
md5sum squashfs-root/resources/viewer-dist/assets/index-CcSV-hHD.js
diff -r squashfs-root/resources/viewer-dist apps/viewer/dist
# AppImage smoke (exit code + page errors + IPC)
TMPDIR=~/workspace/.verify-tmp/v22-v5 VIARA_DESKTOP_SMOKE_TEST=1 ELECTRON_DISABLE_SANDBOX=1 \
  xvfb-run -a ./viara.AppImage --appimage-extract-and-run
# ZIP v9
md5sum artifacts/validation/VIARA-viewer-verification-v9.zip
unzip -t artifacts/validation/VIARA-viewer-verification-v9.zip
unzip -o -q artifacts/validation/VIARA-viewer-verification-v9.zip -d ~/workspace/.verify-tmp/v22-v5/zipv9
find ~/workspace/.verify-tmp/v22-v5/zipv9 -name "index-*.js" -exec md5sum {} \;
# mount gate on the extracted ZIP copy: ~/workspace/.verify-tmp/v22-v5/v22-zip-mount.mjs (port 4199)
TMPDIR=~/workspace/.verify-tmp/v22-v5 flock -w 1800 ~/workspace/.verify-tmp/headless.lock \
  node ~/workspace/.verify-tmp/v22-v5/v22-zip-mount.mjs
# checksums (note: AppImage entry FAILED — stale, see §5)
sha256sum -c artifacts/validation/CHECKSUMS-wave5.sha256
# nginx -t (repo config, documented substitutions only)
#   copy deployment/nginx/nginx.conf to scratch; s/^user nginx;/user root;/;
#   repoint the two includes at the repo's security-headers.conf and /tmp/viara-csp/connect-src.conf
/usr/sbin/nginx -t -c <scratch>/nginx-test.conf -p <scratch>/ -g 'daemon off;'
# icon count / SBOM cross-checks
grep -oE "^\s*\| '[a-zA-Z0-9_-]+'" apps/viewer/src/components/Icon.tsx | wc -l   # → 50
wc -l audit/security/sbom-viewer.csv audit/security/sbom-desktop.csv            # → 277 / 287 (incl. header)
grep -ci "gpl\|agpl\|lgpl" audit/security/sbom-viewer.csv audit/security/sbom-desktop.csv  # → 0 / 0
```
