# Validation — screenshots index

The 10 completion-cycle screenshots in this directory are kept as-is
(desktop 1280×720, 1366×768, 1440×900, 1920×1080, 2560×1440, 3840×2160,
desktop-empty-1440×900, mpr-oblique-1440×900, multiframe-enhanced-mr-4frames,
patient-390×844). The 6 Phase 4 screenshots below were added in Phase 5 —
reused from the Phase 4 sets, **not re-shot** (task §19g).

| File | What it shows |
|---|---|
| `after-web-1400x900-1x1.png` | Phase 4 redesign, web 1×1 @1400×900: header badge, single-row toolbar, viewport with scale bar "20 mm" (no overlap with the status pill — T11 fixed), framebar bottom strip |
| `after-web-1400x900-2x2.png` | Phase 4 redesign, web 2×2 @1400×900: all four slots loaded, canvas 427.5×324.5 each |
| `after-patient-1280x720.png` | Loaded Patient Viewer @1280×720: viewport 380 px, toolbar 104 px (2 rows), study-info strip + series selector |
| `after-patient-notice-1400x900.png` | Patient Viewer full bilingual non-diagnostic notice banner (AR+EN, T14) |
| `after-loc-ar-1400x900.png` | Arabic RTL chrome @1400×900: sidebar right, inspector left, orientation markers never reversed, viewport stays `direction:ltr` |
| `cpr-distance-final.png` | CPR distance measurement (T13): two-click calibrated distance on the CPR canvas |

Reading note (Phase 4 §4, Step 1 verdict): the headless canvas in the web
shots looks black because the main phantom's background is −1024 HU and maps
to black at WW 400 / WL 40 — only the three 3 px markers render (grey ~151).
Image content is verified by pixel readback (marker-triplet geometry exact;
ROI phantom block/disk visible), NOT by eyeballing the black field.
GPU-machine render and real clinical series remain NOT_VERIFIED.

Full Phase 4 sets (35 screenshots, all inspected): `completion/phase4/screenshots/`.
