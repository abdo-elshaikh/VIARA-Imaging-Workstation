/**
 * runtimeConfig.ts — deployment-time runtime configuration (Milestone G2).
 *
 * The viewer is a static SPA: there is no server-side code and no
 * build-time environment to read (Vite `import.meta.env` values are baked
 * in at build time, which is the wrong place for a per-deployment gateway
 * URL). Instead the deployment serves a small `config.json` next to
 * index.html (see deployment/nginx/config.json.template — rendered from
 * the VIEWER_DICOMWEB_BASE_URL / VIEWER_LAUNCH_ORIGIN_ALLOW_LIST env vars
 * at container start; apps/viewer/public/config.json is the empty
 * default shipped by `npm run build`).
 *
 * Rules:
 * - config.json is OPTIONAL. Any failure (404, invalid JSON, wrong shape,
 *   no fetch available) yields `{}` and the viewer behaves exactly as
 *   before — it never blocks startup and never throws.
 * - A base URL the operator already stored (sessionStorage, via the
 *   DICOMweb settings panel) always wins over config.json — OUTSIDE a
 *   launched session. A6-01: in a launched session the stored value is
 *   never used at all (see resolveLaunchBaseUrl): the scoped launch
 *   token goes only to the gateway origin the launch established.
 * - The launch-origin allow-list is carried for the deployment/embedding
 *   host. The viewer has NO postMessage embedding in Milestone G2 and
 *   does not enforce it; it is exposed here so a future embedding
 *   contract can read the same file instead of inventing a second one.
 * - No secrets belong in config.json. The base URL is a public endpoint
 *   address; the study-scoped token still arrives via the launch
 *   fragment and lives in sessionStorage only (see lib/launch.ts).
 */

export interface RuntimeConfig {
  /** DICOMweb (QIDO/WADO-RS) base URL, e.g. http://127.0.0.1:8043. */
  dicomwebBaseUrl?: string;
  /** Origins allowed to embed/launch the viewer (deployment declaration). */
  launchOriginAllowList?: string[];
  /**
   * Default viewer mode for this deployment ('web' | 'desktop' |
   * 'patient'). URL `?mode=` beats this; an invalid value here is
   * dropped (never trusted) and the build default 'web' applies.
   * Added in the three-mode phase (2026-12-01) — previously the
   * config level of mode precedence was inert.
   */
  viewerMode?: string;
}

/** Relative URL, so it resolves against the page URL under any subpath. */
export const RUNTIME_CONFIG_URL = 'config.json';

/**
 * Load and validate config.json. `fetchImpl` is injectable for tests;
 * defaults to the global fetch. Never throws: every failure returns {}.
 */
export async function loadRuntimeConfig(
  fetchImpl: typeof fetch = fetch,
): Promise<RuntimeConfig> {
  try {
    const res = await fetchImpl(RUNTIME_CONFIG_URL);
    if (!res || !res.ok) return {};
    const data: unknown = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const cfg = data as Record<string, unknown>;
    const out: RuntimeConfig = {};
    if (typeof cfg.dicomwebBaseUrl === 'string' && cfg.dicomwebBaseUrl.trim() !== '') {
      out.dicomwebBaseUrl = cfg.dicomwebBaseUrl.trim();
    }
    if (Array.isArray(cfg.launchOriginAllowList)) {
      const origins = cfg.launchOriginAllowList.filter(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      if (origins.length > 0) out.launchOriginAllowList = origins;
    }
    if (typeof cfg.viewerMode === 'string' && cfg.viewerMode.trim() !== '') {
      const v = cfg.viewerMode.trim().toLowerCase();
      if (v === 'web' || v === 'desktop' || v === 'patient') {
        out.viewerMode = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * A6-01 — a DICOMweb base URL is usable only when it is an http(s)
 * URL with a non-empty host. Anything else (empty string, a bare
 * path, a non-http(s) scheme such as `javascript:` or `file:`, a
 * hostless URL) is not a gateway origin and must never receive a
 * bearer token. Used by both resolvers below.
 */
export function isValidDicomWebBaseUrl(value: string | null | undefined): boolean {
  if (!value || value.trim() === '') return false;
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * A6-01 — the base URL for a LAUNCHED session: the gateway origin
 * established by the launch, i.e. the deployment's runtime config
 * ONLY. A stored base URL from another context is never consulted
 * here — it must never receive the scoped launch token. Returns null
 * when the deployment declares no (valid) gateway origin, in which
 * case the caller must refuse the request with an explicit message
 * instead of falling back to any stored value.
 */
export function resolveLaunchBaseUrl(config: RuntimeConfig): string | null {
  const fromConfig = config.dicomwebBaseUrl;
  if (fromConfig && isValidDicomWebBaseUrl(fromConfig)) return fromConfig.trim();
  return null;
}

/**
 * Effective default base URL: an already-stored value wins; otherwise the
 * runtime config's value; otherwise null (no default configured).
 * A6-01: an invalid stored/config value (not an http(s) URL with a
 * host) is ignored instead of being handed to the DICOMweb client —
 * it can never be a legitimate gateway origin.
 */
export function resolveDefaultBaseUrl(
  stored: string | null | undefined,
  config: RuntimeConfig,
): string | null {
  if (stored && isValidDicomWebBaseUrl(stored)) return stored.trim();
  return resolveLaunchBaseUrl(config);
}
