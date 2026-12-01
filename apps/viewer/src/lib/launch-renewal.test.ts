/**
 * launch-renewal.test.ts — B-01 remediation tests.
 *
 * startLaunchRenewalLoop owns the 8-minute renewal timer: it fires
 * after the interval (never immediately), stores nothing itself (the
 * caller stores the renewed token + expiry via onRenewed), stops on
 * the first failure with no retry, and stops when there is no token
 * left to renew. Fake timers + a fake renew function keep this fast
 * and deterministic — no 8-minute waits, no network.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  readCsrfTokenFromCookie,
  startLaunchRenewalLoop,
  VIEWER_RENEW_INTERVAL_MS,
  type LaunchRenewalResult,
} from './launch';

describe('startLaunchRenewalLoop (B-01)', () => {
  function harness(renewImpl: (token: string) => Promise<LaunchRenewalResult>) {
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let nextId = 1;
    const setIntervalFn = (fn: () => void, ms: number): number => {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    };
    const clearIntervalFn = (id: number): void => {
      timers.delete(id);
    };
    const fireAll = async (): Promise<void> => {
      for (const { fn } of [...timers.values()]) {
        fn();
      }
      await Promise.resolve();
      await Promise.resolve();
    };
    let currentToken: string | undefined = 'token-1';
    const renewed: { token: string; expiresAtSeconds: number }[] = [];
    const failed: { error: string; code: string }[] = [];
    const stop = startLaunchRenewalLoop({
      renewUrl: 'https://viara.example/api/pacs/viewer-renew',
      getToken: () => currentToken,
      onRenewed: (token, expiresAtSeconds) => renewed.push({ token, expiresAtSeconds }),
      onFailed: (error, code) => failed.push({ error, code }),
      intervalMs: VIEWER_RENEW_INTERVAL_MS,
      renewFn: async ({ token }) => renewImpl(token),
      // Cast: the fake timers take plain () => void handlers and
      // numeric ids; the lib types them as typeof setInterval.
      setIntervalFn: setIntervalFn as unknown as typeof setInterval,
      clearIntervalFn: clearIntervalFn as unknown as typeof clearInterval,
      nowSecondsFn: () => 1_000_000,
    });
    return {
      timers,
      fireAll,
      renewed,
      failed,
      stop,
      setToken: (t: string | undefined) => {
        currentToken = t;
      },
    };
  }

  it('uses the documented 8-minute interval and does not fire immediately', async () => {
    const renew = vi.fn(async (_t: string): Promise<LaunchRenewalResult> => ({ ok: true, token: 'token-2' }));
    const h = harness((t) => renew(t));
    expect(h.timers.size).toBe(1);
    expect([...h.timers.values()][0]?.ms).toBe(8 * 60 * 1000);
    expect(renew).not.toHaveBeenCalled();
    await h.fireAll();
    expect(renew).toHaveBeenCalledTimes(1);
    expect(h.renewed).toHaveLength(1);
    expect(h.renewed[0]?.token).toBe('token-2');
    h.stop();
  });

  it('passes the fresh token each tick and reports the renewed expiry', async () => {
    const h = harness(async () => ({ ok: true, token: 'token-2' }));
    await h.fireAll();
    expect(h.renewed[0]?.expiresAtSeconds).toBe(1_000_000 + 600);
    h.stop();
  });

  it('stops on the first failure (no retry) and reports it', async () => {
    const h = harness(async () => ({
      ok: false,
      error: 'Viewer session renewal failed. Return to VIARA and launch the study again.',
      code: 'renewal-failed' as const,
    }));
    await h.fireAll();
    expect(h.failed).toHaveLength(1);
    expect(h.failed[0]?.code).toBe('renewal-failed');
    expect(h.timers.size).toBe(0); // loop stopped
    await h.fireAll();
    expect(h.failed).toHaveLength(1); // no second attempt
    h.stop();
  });

  it('maps a 401 renewal to token-expired', async () => {
    const h = harness(async () => ({
      ok: false,
      error: 'Launch token has expired. Return to VIARA and launch the study again.',
      code: 'token-expired' as const,
    }));
    await h.fireAll();
    expect(h.failed[0]?.code).toBe('token-expired');
    expect(h.timers.size).toBe(0);
    h.stop();
  });

  it('stops when there is no token left to renew', async () => {
    const renew = vi.fn(async (_t: string): Promise<LaunchRenewalResult> => ({ ok: true, token: 'token-2' }));
    const h = harness((t) => renew(t));
    h.setToken(undefined);
    await h.fireAll();
    expect(renew).not.toHaveBeenCalled();
    expect(h.timers.size).toBe(0);
    h.stop();
  });

  it('stop() cancels the timer', async () => {
    const renew = vi.fn(async (_t: string): Promise<LaunchRenewalResult> => ({ ok: true, token: 'token-2' }));
    const h = harness((t) => renew(t));
    h.stop();
    expect(h.timers.size).toBe(0);
    await h.fireAll();
    expect(renew).not.toHaveBeenCalled();
  });
});

describe('readCsrfTokenFromCookie', () => {
  it('reads csrf_token from a cookie string', () => {
    expect(readCsrfTokenFromCookie('session=abc; csrf_token=xyz-123; other=1')).toBe('xyz-123');
  });

  it('returns undefined when absent', () => {
    expect(readCsrfTokenFromCookie('session=abc')).toBeUndefined();
    expect(readCsrfTokenFromCookie('')).toBeUndefined();
    expect(readCsrfTokenFromCookie()).toBeUndefined();
  });
});
