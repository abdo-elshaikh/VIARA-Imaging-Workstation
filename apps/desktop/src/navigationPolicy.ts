/**
 * navigationPolicy.ts — navigation / new-window policy for the desktop
 * shell (A6-03).
 *
 * Pure module: no Electron imports, so it is unit-testable from plain
 * Node (see scripts/test-navigation-policy.mjs) and reusable by
 * main.ts, which wires the decisions into
 * `webContents.setWindowOpenHandler`, `will-navigate` and
 * `will-attach-webview`.
 *
 * Threat model (audit A6-03): with no handlers, Electron's default
 * behaviour applies — a future link (help page, update notice,
 * report link) opened with window.open / target=_blank would load
 * inside the app window WITH the preload bridge (`window.viaraDesktop`)
 * attached, i.e. untrusted web content with IPC access. Nothing in the
 * viewer or the shell opens a URL today (grep: zero window.open /
 * target=_blank / location.href), so the gap is latent — but the first
 * future link would become a bridge-exposure vulnerability by default.
 *
 * Policy (deny by default):
 *  1. New windows — DENIED in-app, always. A URL whose origin is on
 *     the allow-list is opened in the system browser instead via
 *     shell.openExternal (main.ts does the opening; this module only
 *     decides). The allow-list is EMPTY today: no external link
 *     exists, so every window.open is denied. Add an origin here only
 *     when a real link ships, with a test.
 *  2. In-page navigation — allowed ONLY back to the viewer document
 *     itself (same file:// path, or same origin + path for the
 *     localhost dev server). Any other navigation is denied, so the
 *     app window can never be steered onto untrusted web content.
 *  3. Webviews — never attached. The viewer uses none; a
 *     will-attach-webview event is always denied.
 */
export type WindowOpenDecision =
  | { action: 'deny' }
  | { action: 'allow-external'; url: string };

/**
 * Origins allowed to open in the system browser (via
 * shell.openExternal) instead of in-app. EMPTY: the viewer has no
 * external links today, so every window.open is denied.
 */
export const ALLOWED_EXTERNAL_ORIGINS: ReadonlySet<string> = new Set<string>([]);

/**
 * Decide a window.open / target=_blank request. Returns 'deny' for
 * everything except an http(s) URL whose origin is allow-listed, which
 * returns 'allow-external' (the caller opens it with
 * shell.openExternal and still denies the in-app window). Unparseable
 * URLs, non-http(s) schemes (file:, javascript:, data:, ...) and
 * non-allow-listed origins are all denied.
 */
export function decideWindowOpen(url: string): WindowOpenDecision {
  try {
    const parsed = new URL(url);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      ALLOWED_EXTERNAL_ORIGINS.has(parsed.origin)
    ) {
      return { action: 'allow-external', url };
    }
  } catch {
    /* Unparseable URL — deny below. */
  }
  return { action: 'deny' };
}

/**
 * True only when `url` is the viewer document itself: the same
 * file:// path (packaged build — any query string, e.g. ?mode=desktop)
 * or the same origin + path (localhost dev server). Everything else —
 * any other file, any other origin — is not the viewer.
 */
export function isViewerDocumentUrl(url: string, viewerUrl: string): boolean {
  try {
    const target = new URL(url);
    const viewer = new URL(viewerUrl);
    if (target.protocol !== viewer.protocol) return false;
    if (target.protocol === 'file:') {
      return target.pathname === viewer.pathname;
    }
    return target.origin === viewer.origin && target.pathname === viewer.pathname;
  } catch {
    return false;
  }
}

/** Decide a will-navigate event: allow only navigation to the viewer document itself. */
export function decideNavigation(url: string, viewerUrl: string): boolean {
  return isViewerDocumentUrl(url, viewerUrl);
}

/** Decide a will-attach-webview event: webviews are never allowed. */
export function decideWebviewAttach(): 'deny' {
  return 'deny';
}
