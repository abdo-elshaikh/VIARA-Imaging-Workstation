/**
 * protocolLaunch.ts — Pure, unit-testable `viara-desktop://` protocol parser,
 * PKCE S256 verifier generator, and trusted server allowlist validator.
 *
 * Security invariants:
 *  - Custom protocol URLs may ONLY carry an opaque 64-hex `txn` identifier:
 *    `viara-desktop://open?txn=<64-hex>`.
 *  - Any URL containing tokens, passwords, server overrides, patient info, or
 *    unknown parameters is strictly REJECTED.
 *  - Arbitrary server URLs supplied via custom protocol arguments are NEVER
 *    accepted; the desktop client only talks to its configured trusted server
 *    allowlist over HTTPS (or explicit loopback http://127.0.0.1 / localhost
 *    for local engineering qualification).
 */
import * as crypto from 'node:crypto';

export const PROTOCOL_SCHEME = 'viara-desktop';
export const TXN_ID_REGEX = /^[a-f0-9]{64}$/;

export const DEFAULT_TRUSTED_SERVER_ORIGINS: readonly string[] = [
  'https://viara.tailcdb840.ts.net:9443',
  'http://127.0.0.1:23000',
  'http://localhost:23000',
];

export type ProtocolParseResult =
  | { ok: true; action: 'open'; txnId: string }
  | { ok: false; code: string; error: string };

/**
 * Normalize and validate a trusted server origin.
 * Allows `https:` origins and explicit loopback `http://127.0.0.1` / `http://localhost`
 * origins only; rejects arbitrary plaintext HTTP, file:, javascript:, credentials in URL, etc.
 */
export function normalizeTrustedServerOrigin(raw: string): string | null {
  try {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:') {
      return parsed.origin;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveTrustedServerAllowlist(
  envOverride?: string,
  extraOrigins: readonly string[] = [],
): string[] {
  const seen = new Set<string>();
  const add = (candidate: string) => {
    const normalized = normalizeTrustedServerOrigin(candidate);
    if (normalized) seen.add(normalized);
  };
  if (envOverride && envOverride.trim().length > 0) {
    for (const part of envOverride.split(',')) add(part);
  }
  for (const extra of extraOrigins) add(extra);
  for (const def of DEFAULT_TRUSTED_SERVER_ORIGINS) add(def);
  return [...seen];
}

export function isTrustedServerOrigin(
  origin: string,
  allowlist: readonly string[],
): boolean {
  const normalized = normalizeTrustedServerOrigin(origin);
  if (!normalized) return false;
  return allowlist.includes(normalized);
}

/**
 * Strictly parse a `viara-desktop://open?txn=<64-hex>` custom protocol URL.
 * Rejects malformed URLs, unknown actions, missing/invalid txn IDs, fragments,
 * and ANY extra query parameters (preventing injection of untrusted server URLs,
 * tokens, or PHI).
 */
export function parseProtocolUrl(rawUrl: unknown): ProtocolParseResult {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0 || rawUrl.length > 512) {
    return { ok: false, code: 'INVALID_URL', error: 'Empty or oversized protocol URL' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, code: 'MALFORMED_URL', error: 'Malformed protocol URL' };
  }
  if (parsed.protocol !== `${PROTOCOL_SCHEME}:`) {
    return { ok: false, code: 'INVALID_SCHEME', error: `Expected ${PROTOCOL_SCHEME}:// scheme` };
  }
  if (parsed.username || parsed.password || parsed.hash) {
    return {
      ok: false,
      code: 'FORBIDDEN_URL_COMPONENT',
      error: 'Credentials and fragments are forbidden in protocol URLs',
    };
  }
  const hostAction = (parsed.hostname || '').toLowerCase();
  const pathAction = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  const action = hostAction || pathAction;
  if (action !== 'open' || (hostAction === 'open' && pathAction !== '')) {
    return { ok: false, code: 'UNSUPPORTED_ACTION', error: `Unsupported protocol action: ${action || '(empty)'}` };
  }
  const keys = [...parsed.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== 'txn') {
    return {
      ok: false,
      code: 'FORBIDDEN_PARAMS',
      error: 'Protocol URL must contain ONLY the opaque txn parameter',
    };
  }
  const txnId = parsed.searchParams.get('txn') ?? '';
  if (!TXN_ID_REGEX.test(txnId)) {
    return {
      ok: false,
      code: 'INVALID_TXN_ID',
      error: 'Launch transaction identifier must be 64 lowercase hex characters',
    };
  }
  return { ok: true, action: 'open', txnId };
}

/** Extract the first `viara-desktop://` argument from process.argv or second-instance argv. */
export function extractProtocolUrlFromArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.toLowerCase().startsWith(`${PROTOCOL_SCHEME}://`)) {
      return arg;
    }
  }
  return null;
}

/** Generate a fresh 256-bit PKCE S256 verifier/challenge pair. */
export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'utf8')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}
