import { describe, expect, it } from 'vitest';
import {
  normalizeGuardResult,
  patientGuard,
  toModeAction,
  validatePatientScope,
  PATIENT_RESTRICTED_ACTIONS,
} from './patientScope';

describe('validatePatientScope', () => {
  it('refuses with no-launch when there is no launch', () => {
    const r = validatePatientScope(null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('no-launch');
  });

  it('refuses a multi-study launch and loads nothing', () => {
    const r = validatePatientScope({ studyInstanceUIDs: ['1.2.3.4', '1.2.3.5'] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('multi-study-scope');
      expect(r.message).toContain('2 studies');
    }
  });

  it('refuses a study outside the launch scope', () => {
    const r = validatePatientScope({ studyInstanceUIDs: ['1.2.3.4'] }, '9.9.9.9');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('out-of-scope');
  });

  it('accepts the single in-scope study', () => {
    const r = validatePatientScope({ studyInstanceUIDs: ['1.2.3.4'] }, '1.2.3.4');
    expect(r).toEqual({ ok: true, studyUID: '1.2.3.4' });
  });

  it('accepts a single-study launch with no study selected yet', () => {
    const r = validatePatientScope({ studyInstanceUIDs: ['1.2.3.4'] });
    expect(r).toEqual({ ok: true, studyUID: '1.2.3.4' });
  });
});

describe('patientGuard', () => {
  it('refuses every restricted action in patient mode (via the modes.ts guard)', () => {
    for (const action of PATIENT_RESTRICTED_ACTIONS) {
      const r = patientGuard('patient', toModeAction(action));
      expect(r.allowed).toBe(false);
      if (!r.allowed) expect(r.reason).toBeTruthy();
    }
  });

  it('maps UI action names to modes.ts capability keys', () => {
    expect(toModeAction('measure')).toBe('measure');
    expect(toModeAction('angle')).toBe('measure');
    expect(toModeAction('point')).toBe('measure');
    expect(toModeAction('text')).toBe('measure');
    expect(toModeAction('roi')).toBe('roiAnnotate');
    expect(toModeAction('annotate')).toBe('roiAnnotate');
    expect(toModeAction('segment')).toBe('segment');
    expect(toModeAction('register')).toBe('register');
    expect(toModeAction('compare')).toBe('compare');
    expect(toModeAction('export')).toBe('pngExport');
  });

  it('allows non-restricted actions in patient mode and everything in web mode', () => {
    expect(patientGuard('patient', 'zoomPan').allowed).toBe(true);
    expect(patientGuard('patient', 'windowLevel').allowed).toBe(true);
    expect(patientGuard('web', 'measure').allowed).toBe(true);
  });

  it('SEC-03: a failed launch reports its own code, not no-launch', () => {
    const expired = validatePatientScope(null, null, 'token-expired');
    expect(expired.ok).toBe(false);
    if (!expired.ok) {
      expect(expired.code).toBe('token-expired');
      expect(expired.message).toMatch(/expired/i);
    }
    // No failure code at all stays no-launch.
    const none = validatePatientScope(null);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.code).toBe('no-launch');
  });
});

describe('normalizeGuardResult', () => {
  it('normalises a boolean guard return', () => {
    expect(normalizeGuardResult(true, 'measure')).toEqual({ allowed: true });
    expect(normalizeGuardResult(false, 'measure').allowed).toBe(false);
  });

  it('passes an object guard return through, and refuses on undefined', () => {
    expect(normalizeGuardResult({ allowed: true }, 'measure')).toEqual({ allowed: true });
    expect(normalizeGuardResult(undefined, 'measure').allowed).toBe(false);
  });
});
