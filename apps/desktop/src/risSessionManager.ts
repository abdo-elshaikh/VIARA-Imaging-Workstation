/**
 * risSessionManager.ts — Main-process VIARA RIS/PACS native authorization &
 * synchronization manager.
 *
 * Security invariants:
 *  - PKCE `codeVerifier` and redeemed `viewerToken` live strictly in main-process
 *    memory and are NEVER written to disk or application logs.
 *  - Talks ONLY to origins on the trusted server allowlist with standard Node/Chromium
 *    TLS certificate verification (rejectUnauthorized is never disabled).
 *  - Every study switch clears the previous session before applying the new one.
 *  - All RIS synchronization calls (measurements, bookmarks, context, renew, logout)
 *    execute over HTTPS from the main process using the study-scoped desktop JWT.
 */
import * as crypto from 'node:crypto';
import * as os from 'node:os';
import {
  generatePkcePair,
  isTrustedServerOrigin,
  parseProtocolUrl,
  resolveTrustedServerAllowlist,
} from './protocolLaunch';
import type {
  DesktopRisLaunchState,
  DesktopRisSessionInfo,
  DesktopSyncBookmarkPayload,
  DesktopSyncMeasurementPayload,
  DesktopSyncResult,
} from './preload-api';

const POLL_INTERVAL_MS = 1200;
const MAX_POLL_WINDOW_MS = 125_000;
const RENEW_INTERVAL_MS = 8 * 60 * 1000;

interface ActiveRisSession {
  serverOrigin: string;
  viewerToken: string;
  expiresAt: string;
  examId: string;
  orderNumber: string | null;
  studyInstanceUids: string[];
  dicomwebBaseUrl: string;
  permittedOperations: string[];
  patientIdentity: DesktopRisSessionInfo['patientIdentity'];
  studyContext: DesktopRisSessionInfo['studyContext'];
}

export interface RisSessionManagerOptions {
  appVersion: string;
  getPreferredServerOrigin: () => string;
  onLaunchStateChanged: (state: DesktopRisLaunchState) => void;
  onSessionChanged: (session: DesktopRisSessionInfo | null) => void;
  log?: (...args: unknown[]) => void;
}

export class RisSessionManager {
  private readonly appVersion: string;
  private readonly getPreferredServerOrigin: () => string;
  private readonly onLaunchStateChanged: (state: DesktopRisLaunchState) => void;
  private readonly onSessionChanged: (session: DesktopRisSessionInfo | null) => void;
  private readonly log: (...args: unknown[]) => void;
  private readonly deviceFingerprint: string;

  private activeSession: ActiveRisSession | null = null;
  private launchState: DesktopRisLaunchState = { phase: 'idle' };
  private activeLaunchAbort: AbortController | null = null;
  private renewTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: RisSessionManagerOptions) {
    this.appVersion = opts.appVersion;
    this.getPreferredServerOrigin = opts.getPreferredServerOrigin;
    this.onLaunchStateChanged = opts.onLaunchStateChanged;
    this.onSessionChanged = opts.onSessionChanged;
    this.log = opts.log ?? (() => {});
    this.deviceFingerprint = crypto
      .createHash('sha256')
      .update(`${os.hostname()}:${process.platform}:${process.arch}:${process.pid}`)
      .digest('hex')
      .slice(0, 32);
  }

  getTrustedAllowlist(): string[] {
    const preferred = this.getPreferredServerOrigin();
    return resolveTrustedServerAllowlist(
      process.env.VIARA_DESKTOP_TRUSTED_SERVERS,
      preferred ? [preferred] : [],
    );
  }

  getLaunchState(): DesktopRisLaunchState {
    return this.launchState;
  }

  /** Main-process-only accessor for backend-mediated medical media export requests */
  getMainProcessCredentials(): { serverOrigin: string; viewerToken: string; examId: string } | null {
    if (!this.activeSession) return null;
    return {
      serverOrigin: this.activeSession.serverOrigin,
      viewerToken: this.activeSession.viewerToken,
      examId: this.activeSession.examId,
    };
  }

  getPublicSession(): DesktopRisSessionInfo | null {
    if (!this.activeSession) return null;
    return {
      serverOrigin: this.activeSession.serverOrigin,
      viewerToken: this.activeSession.viewerToken,
      expiresAt: this.activeSession.expiresAt,
      examId: this.activeSession.examId,
      orderNumber: this.activeSession.orderNumber,
      studyInstanceUids: [...this.activeSession.studyInstanceUids],
      dicomwebBaseUrl: this.activeSession.dicomwebBaseUrl,
      permittedOperations: [...this.activeSession.permittedOperations],
      patientIdentity: { ...this.activeSession.patientIdentity },
      studyContext: { ...this.activeSession.studyContext },
    };
  }

  getAuthorizedReportUrl(): string | null {
    if (!this.activeSession) return null;
    const allowlist = this.getTrustedAllowlist();
    if (!isTrustedServerOrigin(this.activeSession.serverOrigin, allowlist)) return null;
    return `${this.activeSession.serverOrigin}/pacs/viewer?examId=${encodeURIComponent(this.activeSession.examId)}`;
  }

  private setLaunchState(next: DesktopRisLaunchState): void {
    this.launchState = next;
    this.onLaunchStateChanged(next);
  }

  private stopRenewTimer(): void {
    if (this.renewTimer) {
      clearInterval(this.renewTimer);
      this.renewTimer = null;
    }
  }

  cancelPendingLaunch(): void {
    if (this.activeLaunchAbort) {
      this.activeLaunchAbort.abort();
      this.activeLaunchAbort = null;
    }
    if (this.launchState.phase === 'claiming' || this.launchState.phase === 'awaiting-approval') {
      this.setLaunchState({ phase: 'cancelled', message: 'Launch cancelled by user.' });
    }
  }

  async handleProtocolUrl(rawUrl: string): Promise<void> {
    const parsed = parseProtocolUrl(rawUrl);
    if (!parsed.ok) {
      this.log('rejected malformed protocol URL:', parsed.code);
      this.setLaunchState({
        phase: 'error',
        code: parsed.code,
        message: `Rejected invalid launch URL (${parsed.code}).`,
      });
      return;
    }

    // Cancel any previous pending launch handshake
    if (this.activeLaunchAbort) {
      this.activeLaunchAbort.abort();
    }
    const controller = new AbortController();
    this.activeLaunchAbort = controller;

    const allowlist = this.getTrustedAllowlist();
    if (allowlist.length === 0) {
      this.setLaunchState({
        phase: 'error',
        code: 'NO_TRUSTED_SERVERS',
        message: 'No trusted VIARA server origins are configured.',
      });
      return;
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const deviceInfo = {
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname().slice(0, 64),
      appVersion: this.appVersion,
      deviceFingerprint: this.deviceFingerprint,
    };

    this.setLaunchState({
      phase: 'claiming',
      txnPrefix: parsed.txnId.slice(0, 12),
      message: 'Contacting trusted VIARA server to claim launch…',
    });

    // Claim against trusted allowlist (preferred server first)
    let matchedServer: string | null = null;
    let shortCode = '';
    let expiresAt = '';
    let lastError = 'Could not reach any trusted VIARA server.';
    let lastCode = 'CLAIM_FAILED';

    for (const origin of allowlist) {
      if (controller.signal.aborted) return;
      try {
        const res = await fetch(`${origin}/api/pacs/desktop-launch/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ txnId: parsed.txnId, codeChallenge, deviceInfo }),
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.ok && body.success) {
          matchedServer = origin;
          shortCode = String(body.shortCode || '');
          expiresAt = String(body.expiresAt || '');
          break;
        }
        if (res.status === 404) {
          lastError = String(body.message || body.error || 'Launch transaction not found');
          lastCode = String(body.code || 'TXN_NOT_FOUND');
          continue; // Try next trusted server
        }
        lastError = String(body.message || body.error || `HTTP ${res.status}`);
        lastCode = String(body.code || `HTTP_${res.status}`);
        break;
      } catch (err) {
        if (controller.signal.aborted) return;
        lastError = err instanceof Error ? err.message : String(err);
        lastCode = 'NETWORK_ERROR';
      }
    }

    if (!matchedServer) {
      this.setLaunchState({
        phase: 'error',
        code: lastCode,
        message: lastError,
      });
      return;
    }

    this.setLaunchState({
      phase: 'awaiting-approval',
      txnPrefix: parsed.txnId.slice(0, 12),
      serverOrigin: matchedServer,
      shortCode,
      expiresAt,
      message: `Confirm pairing code ${shortCode} in your VIARA browser window to authorize study access.`,
    });

    // Poll redeem until browser explicitly approves, cancels, or expires
    const deadline = Date.now() + MAX_POLL_WINDOW_MS;
    while (!controller.signal.aborted && Date.now() < deadline) {
      try {
        const res = await fetch(`${matchedServer}/api/pacs/desktop-launch/redeem`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ txnId: parsed.txnId, codeVerifier }),
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;

        if (res.ok && body.success && typeof body.viewerToken === 'string') {
          this.stopRenewTimer();
          // Clear previous session cleanly before switching patients/studies
          if (this.activeSession) {
            this.activeSession = null;
            this.onSessionChanged(null);
          }

          const dicomwebPath = typeof body.dicomwebPath === 'string' ? body.dicomwebPath : '/api/pacs/dicom-web';
          const studyUids = Array.isArray(body.studyInstanceUids)
            ? body.studyInstanceUids.map((u) => String(u)).filter(Boolean)
            : [];
          const pi = (body.patientIdentity && typeof body.patientIdentity === 'object')
            ? (body.patientIdentity as Record<string, unknown>)
            : {};
          const sc = (body.studyContext && typeof body.studyContext === 'object')
            ? (body.studyContext as Record<string, unknown>)
            : {};

          this.activeSession = {
            serverOrigin: matchedServer,
            viewerToken: body.viewerToken,
            expiresAt: String(body.expiresAt || ''),
            examId: String(body.examId || ''),
            orderNumber: body.orderNumber ? String(body.orderNumber) : null,
            studyInstanceUids: studyUids,
            dicomwebBaseUrl: `${matchedServer}${dicomwebPath}`,
            permittedOperations: Array.isArray(body.permittedOperations)
              ? body.permittedOperations.map((p) => String(p))
              : ['read_dicom'],
            patientIdentity: {
              patientId: String(pi.patientId || ''),
              mrn: pi.mrn ? String(pi.mrn) : null,
              assigningAuthority: pi.assigningAuthority ? String(pi.assigningAuthority) : null,
              organizationId: pi.organizationId ? String(pi.organizationId) : null,
              branchId: pi.branchId ? String(pi.branchId) : null,
            },
            studyContext: {
              accession: String(sc.accession || ''),
              modality: String(sc.modality || ''),
              studyDescription: String(sc.studyDescription || ''),
              examStatus: String(sc.examStatus || 'Reporting'),
              reportLocked: Boolean(sc.reportLocked),
            },
          };

          this.setLaunchState({
            phase: 'authorized',
            txnPrefix: parsed.txnId.slice(0, 12),
            serverOrigin: matchedServer,
            shortCode,
            message: 'Authorized study session active.',
          });
          this.onSessionChanged(this.getPublicSession());
          this.startRenewTimer();
          return;
        }

        const errCode = String(body.code || '');
        if (res.status === 403 && errCode === 'TXN_NOT_APPROVED') {
          await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
          continue;
        }
        // Terminal failure (cancelled, expired, invalid verifier, parent revoked, replayed)
        this.setLaunchState({
          phase: errCode === 'TXN_EXPIRED' ? 'expired' : errCode === 'TXN_CANCELLED' ? 'cancelled' : 'error',
          code: errCode || `HTTP_${res.status}`,
          message: String(body.message || body.error || `Authorization failed (HTTP ${res.status})`),
        });
        return;
      } catch (err) {
        if (controller.signal.aborted) return;
        // Transient network hiccup during polling — keep trying until deadline
        this.log('redeem poll network error:', err instanceof Error ? err.message : String(err));
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      }
    }

    if (!controller.signal.aborted) {
      this.setLaunchState({
        phase: 'expired',
        code: 'APPROVAL_TIMEOUT',
        message: 'Timed out waiting for browser authorization.',
      });
    }
  }

  private startRenewTimer(): void {
    this.stopRenewTimer();
    this.renewTimer = setInterval(() => {
      void this.renewSession();
    }, RENEW_INTERVAL_MS);
    if (typeof this.renewTimer.unref === 'function') {
      this.renewTimer.unref();
    }
  }

  async renewSession(): Promise<DesktopSyncResult> {
    if (!this.activeSession) {
      return { ok: false, statusCode: 401, error: 'No active RIS desktop session' };
    }
    try {
      const res = await fetch(`${this.activeSession.serverOrigin}/api/pacs/desktop-sync/renew`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.activeSession.viewerToken}`,
          'Content-Type': 'application/json',
        },
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && typeof body.viewerToken === 'string') {
        this.activeSession.viewerToken = body.viewerToken;
        this.activeSession.expiresAt = String(body.expiresAt || this.activeSession.expiresAt);
        this.onSessionChanged(this.getPublicSession());
        return { ok: true, statusCode: res.status, data: { expiresAt: this.activeSession.expiresAt } };
      }
      if (res.status === 401 || res.status === 403) {
        this.clearLocalSession('Session expired or revoked by VIARA RIS.');
      }
      return {
        ok: false,
        statusCode: res.status,
        error: String(body.message || body.error || `Renewal failed (HTTP ${res.status})`),
      };
    } catch (err) {
      return { ok: false, statusCode: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async syncMeasurement(payload: DesktopSyncMeasurementPayload): Promise<DesktopSyncResult> {
    if (!this.activeSession) {
      return { ok: false, statusCode: 401, error: 'No active RIS desktop session' };
    }
    const idempotencyKey = payload.idempotencyKey || `m-${payload.measurementId || crypto.randomUUID()}`;
    try {
      const res = await fetch(`${this.activeSession.serverOrigin}/api/pacs/desktop-sync/measurements`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.activeSession.viewerToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) {
        this.clearLocalSession('Desktop session expired or revoked.');
      }
      return res.ok
        ? { ok: true, statusCode: res.status, data: body }
        : { ok: false, statusCode: res.status, error: String(body.message || body.error || `HTTP ${res.status}`), data: body };
    } catch (err) {
      return { ok: false, statusCode: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async syncBookmark(payload: DesktopSyncBookmarkPayload): Promise<DesktopSyncResult> {
    if (!this.activeSession) {
      return { ok: false, statusCode: 401, error: 'No active RIS desktop session' };
    }
    const idempotencyKey =
      payload.idempotencyKey || `bm-${payload.sopInstanceUid}-${payload.frameNumber}`;
    try {
      const res = await fetch(`${this.activeSession.serverOrigin}/api/pacs/desktop-sync/bookmarks`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.activeSession.viewerToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) {
        this.clearLocalSession('Desktop session expired or revoked.');
      }
      return res.ok
        ? { ok: true, statusCode: res.status, data: body }
        : { ok: false, statusCode: res.status, error: String(body.message || body.error || `HTTP ${res.status}`), data: body };
    } catch (err) {
      return { ok: false, statusCode: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async fetchSyncContext(): Promise<DesktopSyncResult> {
    if (!this.activeSession) {
      return { ok: false, statusCode: 401, error: 'No active RIS desktop session' };
    }
    try {
      const res = await fetch(`${this.activeSession.serverOrigin}/api/pacs/desktop-sync/context`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.activeSession.viewerToken}` },
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 401) {
        this.clearLocalSession('Desktop session expired or revoked.');
      }
      return res.ok
        ? { ok: true, statusCode: res.status, data: body }
        : { ok: false, statusCode: res.status, error: String(body.message || body.error || `HTTP ${res.status}`) };
    } catch (err) {
      return { ok: false, statusCode: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async logoutSession(): Promise<DesktopSyncResult> {
    const session = this.activeSession;
    this.stopRenewTimer();
    this.activeSession = null;
    this.onSessionChanged(null);
    this.setLaunchState({ phase: 'idle', message: 'Signed out of RIS session.' });
    if (!session) return { ok: true, statusCode: 200 };
    try {
      const res = await fetch(`${session.serverOrigin}/api/pacs/desktop-sync/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.viewerToken}` },
      });
      return { ok: res.ok, statusCode: res.status };
    } catch (err) {
      return { ok: false, statusCode: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private clearLocalSession(reason: string): void {
    this.stopRenewTimer();
    this.activeSession = null;
    this.onSessionChanged(null);
    this.setLaunchState({ phase: 'expired', code: 'SESSION_EXPIRED', message: reason });
  }

  dispose(): void {
    this.stopRenewTimer();
    if (this.activeLaunchAbort) {
      this.activeLaunchAbort.abort();
      this.activeLaunchAbort = null;
    }
    this.activeSession = null;
  }
}
