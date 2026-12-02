# Validation — security disposition (Phase 5)

## Final OSV scan (2026-12-02T05:16:17Z, `osv-scan-results-phase5.json`)

Method: `osv-scan.mjs` in this directory (unmodified copy of the audit
scanner): every `name@version` from the `packages` map of each lockfile,
one `POST https://api.osv.dev/v1/querybatch` per lockfile, then
`GET /v1/vulns/{id}` per advisory. A package with no returned vulns is "no
KNOWN vulnerability in OSV for this exact version" — never "secure".
`npm audit` is blocked in this VM by the egress proxy (403 `policy_denied`)
and was not used as evidence.

| Scope | Packages queried | Packages with vulns | Hits |
|---|---|---|---|
| viewer (`apps/viewer/package-lock.json`, sha256 `a06e2b91…`) | 261 | 0 | **0** |
| desktop (`apps/desktop/package-lock.json`, sha256 `cbfbc394…` post-override) | 266 | 0 | **0** |
| **Total** | | | **0** |

## What changed in Phase 5

1. **Pre-override re-scan (2026-12-02T05:15:30Z, `osv-scan-pre-override-phase5.json`):**
   viewer 0/261; desktop **19 hits in 2 dev-only packages** (minimatch ×2
   MODERATE, tar ×17 — 16 HIGH + 1 MODERATE). The tar count grew from 1 (Dec 1)
   to 17 because OSV is a live database: 16 new tar@7.5.24 advisories appeared
   since the RB-D scan (symlink-containment bypasses, PAX-header injection,
   zstd-magic crash, memory/CPU exhaustion, async-extraction deadlock).
2. **Call-site re-probe (this phase, `node_modules/` present — the condition
   RB-D §1.6 required):** in `app-builder-lib@26.18.0`, `tar` is used ONLY via
   the async file API `tar.extract({ file, cwd, strip: 1 })`
   (`out/util/electronGet.js:217,234`) to unpack official Electron/toolset
   release tarballs fetched over HTTPS from GitHub; `minimatch` is used only
   via `new Minimatch(pattern, {dot:true})` on developer-authored
   `build.files` patterns (`out/fileMatcher.js`) — `escape()` is never called.
   Consequence: GHSA-25mm (UnpackSync) and both minimatch advisories are NOT
   reachable through `app-builder-lib`'s actual calls, but the symlink/PAX
   advisories DO apply to the `tar.extract` path actually used (a compromised
   upstream release tarball could escape `cwd`). A waiver was no longer the
   honest disposition for 17 advisories on a load-bearing path.
3. **Overrides applied** (`apps/desktop/package.json`, exact pins, no
   force-upgrade): `"overrides": {"minimatch": "11.0.8", "tar": "8.0.2"}`.
   11.0.8 fixes both minimatch advisories; 8.0.2 is the maximum fixed version
   across all 17 tar advisories (one requires 8.0.2, the rest 8.0.0).
4. **Full packaging re-validation after the overrides** (required because
   `tar` is load-bearing in the packaging path): `npm install` (lockfile
   minimatch 11.0.8 / tar 8.0.2), `pack:linux` exit 0, `dist:linux` exit 0
   (AppImage 128,761,832 bytes, md5 `3cf57e84…`), embedded viewer-dist
   byte-identical to `apps/viewer/dist/` (`diff -rq` clean, bundle md5
   `7231b5c0…`), AppImage smoke exit 0 (mounted, 0 page errors, IPC abuse
   probes all rejected), IPC 15/15, navigation 7/7, desktop mount PASS,
   upgrade 0.1.0 → 0.1.1 → 0.1.0 PASS with preferences preserved.
5. **Post-override re-scan: 0 hits total** (table above). The desktop
   lockfile changed (sha256 `c7c3627c…` → `cbfbc394…`); the viewer lockfile
   is untouched (`a06e2b91…`, identical to RB-D).

## Disposition

- **BL-03 CLOSED (Phase 5).** Viewer 0/261, desktop 0/266 after justified
  overrides + end-to-end packaging re-validation. No waiver was needed.
- Standing rule (unchanged): re-run this OSV scan after any dependency
  change and before any release; OSV is a live database (16 tar advisories
  appeared in one day). Never run `npm audit` in this tree without checking
  `git status` afterwards (it rewrites lockfiles).
- Scope limit: OSV covers known advisories for exact locked versions only.
  The viewer bundle contains no locked vulnerable version (0 hits), and the
  desktop advisories were dev-only build tooling, never shipped in the viewer
  bundle or the AppImage runtime.
