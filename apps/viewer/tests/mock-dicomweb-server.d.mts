/**
 * Type declarations for mock-dicomweb-server.mjs (used by
 * src/lib/dicomweb.test.ts). The .mjs itself uses Node built-ins only.
 */

export interface MockDicomwebRequest {
  method: string | undefined;
  pathname: string;
  authorization: string | null;
}

export interface MockDicomwebServer {
  url: string;
  port: number;
  requests: MockDicomwebRequest[];
  close(): Promise<void>;
}

/**
 * G1 scoped mode (mimics the VIARA gateway contract — see the .mjs
 * header and docs/reverse-engineering/18-viara-launch-contract.md).
 * All tokens are opaque test sentinels, never real credentials.
 */
export interface MockDicomwebScopedOptions {
  /** Bearer token the mock accepts as the scoped viewer token. */
  scopedToken?: string;
  /** Study UIDs the scoped token is allowed to fetch. */
  scopedStudyUIDs?: string[];
  /** Bearer token answered 401 TOKEN_EXPIRED. */
  expiredToken?: string;
  /** Token POST /viewer-renew issues (accepted afterwards). */
  renewedToken?: string;
}

export function startMockDicomwebServer(
  port?: number,
  options?: MockDicomwebScopedOptions,
): Promise<MockDicomwebServer>;
