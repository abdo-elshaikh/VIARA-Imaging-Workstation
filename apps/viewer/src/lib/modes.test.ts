import { describe, expect, it } from 'vitest';
import {
  auditModeField,
  guardAction,
  isReadOnlyMode,
  MODE_CAPABILITIES,
  MODE_CAPABILITY_KEYS,
  MODE_LABELS,
  parseMode,
  resolveMode,
  VIEWER_MODES,
  type ModeAction,
  type ModeCapabilities,
  type ViewerMode,
} from './modes';

/** The matrix as declared in docs/delivery/modes.md §2 — the tests assert the code matches the doc. */
const EXPECTED: Record<ViewerMode, ModeCapabilities> = {
  web: {
    viewNavigate: true,
    windowLevel: true,
    zoomPan: true,
    keyImages: true,
    reportView: false,
    measure: true,
    roiAnnotate: true,
    segment: true,
    register: true,
    compare: true,
    hangingProtocols: true,
    mpr3d: true,
    cine: true,
    persistence: true,
    dicomwebBrowse: true,
    pngExport: true,
    localFileImport: true,
    settings: true,
  },
  desktop: {
    viewNavigate: true,
    windowLevel: true,
    zoomPan: true,
    keyImages: true,
    reportView: false,
    measure: true,
    roiAnnotate: true,
    segment: true,
    register: true,
    compare: true,
    hangingProtocols: true,
    mpr3d: true,
    cine: true,
    persistence: true,
    dicomwebBrowse: true,
    pngExport: true,
    localFileImport: true,
    settings: true,
  },
  patient: {
    viewNavigate: true,
    windowLevel: true,
    zoomPan: true,
    keyImages: true,
    reportView: true,
    measure: false,
    roiAnnotate: false,
    segment: false,
    register: false,
    compare: false,
    hangingProtocols: false,
    mpr3d: false,
    cine: true,
    persistence: false,
    dicomwebBrowse: false,
    pngExport: false,
    localFileImport: false,
    settings: false,
  },
};

/** Capabilities the patient mode must NOT have (task requirement + modes.md §2). */
const PATIENT_REFUSED: ModeAction[] = [
  'measure',
  'roiAnnotate',
  'segment',
  'register',
  'compare',
  'mpr3d',
  'persistence',
  'dicomwebBrowse',
  'pngExport',
  'localFileImport',
];

/** Capabilities the patient mode DOES have (view-only). */
const PATIENT_ALLOWED: ModeAction[] = [
  'viewNavigate',
  'windowLevel',
  'zoomPan',
  'keyImages',
  'reportView',
  'cine',
];

describe('parseMode', () => {
  it('accepts each valid mode verbatim', () => {
    expect(parseMode('web')).toBe('web');
    expect(parseMode('desktop')).toBe('desktop');
    expect(parseMode('patient')).toBe('patient');
  });

  it('normalises case and surrounding whitespace', () => {
    expect(parseMode('Web')).toBe('web');
    expect(parseMode('DESKTOP')).toBe('desktop');
    expect(parseMode('  patient  ')).toBe('patient');
    expect(parseMode('\tWeb\n')).toBe('web');
  });

  it('resolves unknown strings to web', () => {
    expect(parseMode('patiant')).toBe('web');
    expect(parseMode('mobile')).toBe('web');
    expect(parseMode('admin')).toBe('web');
    expect(parseMode('viewer')).toBe('web');
  });

  it('resolves empty and blank strings to web', () => {
    expect(parseMode('')).toBe('web');
    expect(parseMode('   ')).toBe('web');
  });

  it('resolves non-strings to web', () => {
    expect(parseMode(null)).toBe('web');
    expect(parseMode(undefined)).toBe('web');
    expect(parseMode(42)).toBe('web');
    expect(parseMode(true)).toBe('web');
    expect(parseMode({})).toBe('web');
    expect(parseMode(['patient'])).toBe('web');
  });

  it('does not accept near-misses or prefixes', () => {
    expect(parseMode('patients')).toBe('web');
    expect(parseMode('web-viewer')).toBe('web');
    expect(parseMode('desktop2')).toBe('web');
  });
});

describe('resolveMode', () => {
  it('URL param wins over runtime config and build default', () => {
    expect(
      resolveMode({
        urlParam: 'patient',
        runtimeConfig: { viewerMode: 'desktop' },
        buildDefault: 'web',
      }),
    ).toBe('patient');
  });

  it('runtime config wins over the build default when no URL param', () => {
    expect(
      resolveMode({
        runtimeConfig: { viewerMode: 'desktop' },
        buildDefault: 'web',
      }),
    ).toBe('desktop');
    expect(
      resolveMode({
        urlParam: undefined,
        runtimeConfig: { viewerMode: 'patient' },
        buildDefault: 'desktop',
      }),
    ).toBe('patient');
  });

  it('build default is used when URL and config are absent', () => {
    expect(resolveMode({ buildDefault: 'desktop' })).toBe('desktop');
    expect(resolveMode({ urlParam: undefined, runtimeConfig: {}, buildDefault: 'patient' })).toBe(
      'patient',
    );
  });

  it('falls back to web when everything is absent', () => {
    expect(resolveMode({})).toBe('web');
    expect(resolveMode()).toBe('web');
    expect(
      resolveMode({ urlParam: undefined, runtimeConfig: null, buildDefault: undefined }),
    ).toBe('web');
  });

  it('an invalid URL param falls through to runtime config (not to web)', () => {
    expect(
      resolveMode({
        urlParam: 'patiant',
        runtimeConfig: { viewerMode: 'patient' },
        buildDefault: 'web',
      }),
    ).toBe('patient');
  });

  it('an invalid URL param and invalid config fall through to the build default', () => {
    expect(
      resolveMode({
        urlParam: 'nope',
        runtimeConfig: { viewerMode: 'also-nope' },
        buildDefault: 'desktop',
      }),
    ).toBe('desktop');
  });

  it('all-invalid inputs fall back to web', () => {
    expect(
      resolveMode({
        urlParam: 'nope',
        runtimeConfig: { viewerMode: 42 },
        buildDefault: '',
      }),
    ).toBe('web');
  });

  it('a null runtime config is treated as absent', () => {
    expect(resolveMode({ urlParam: null, runtimeConfig: null, buildDefault: 'patient' })).toBe(
      'patient',
    );
  });

  it('normalises case/whitespace at every level', () => {
    expect(resolveMode({ urlParam: '  PATIENT ' })).toBe('patient');
    expect(resolveMode({ runtimeConfig: { viewerMode: 'Desktop' } })).toBe('desktop');
    expect(resolveMode({ buildDefault: ' WEB ' })).toBe('web');
  });

  it('a valid URL param beats a valid config even when the config differs', () => {
    expect(
      resolveMode({ urlParam: 'web', runtimeConfig: { viewerMode: 'patient' } }),
    ).toBe('web');
  });
});

describe('MODE_CAPABILITIES matrix', () => {
  it('covers exactly the three modes', () => {
    expect(Object.keys(MODE_CAPABILITIES).sort()).toEqual([...VIEWER_MODES].sort());
    expect(VIEWER_MODES).toEqual(['web', 'desktop', 'patient']);
  });

  it('covers exactly the 18 declared capabilities per mode', () => {
    expect(MODE_CAPABILITY_KEYS).toHaveLength(18);
    for (const mode of VIEWER_MODES) {
      expect(Object.keys(MODE_CAPABILITIES[mode]).sort()).toEqual(
        [...MODE_CAPABILITY_KEYS].sort(),
      );
    }
  });

  it('matches the declared matrix for web', () => {
    expect(MODE_CAPABILITIES.web).toEqual(EXPECTED.web);
  });

  it('matches the declared matrix for desktop', () => {
    expect(MODE_CAPABILITIES.desktop).toEqual(EXPECTED.desktop);
  });

  it('matches the declared matrix for patient', () => {
    expect(MODE_CAPABILITIES.patient).toEqual(EXPECTED.patient);
  });

  it('web and desktop share the full row in this workstream', () => {
    expect(MODE_CAPABILITIES.desktop).toEqual(MODE_CAPABILITIES.web);
  });

  it('patient has exactly the 6 view-only capabilities', () => {
    const allowed = (Object.keys(MODE_CAPABILITIES.patient) as ModeAction[]).filter(
      (k) => MODE_CAPABILITIES.patient[k],
    );
    expect(allowed.sort()).toEqual([...PATIENT_ALLOWED].sort());
  });

  it('patient does NOT have measure / roiAnnotate / segment / register / compare / mpr3d / persistence / dicomwebBrowse / pngExport / localFileImport', () => {
    for (const action of PATIENT_REFUSED) {
      expect(MODE_CAPABILITIES.patient[action]).toBe(false);
    }
  });

  it('patient also does NOT have hangingProtocols or settings', () => {
    expect(MODE_CAPABILITIES.patient.hangingProtocols).toBe(false);
    expect(MODE_CAPABILITIES.patient.settings).toBe(false);
  });

  it('reportView is available in patient mode only (PatientView is the report panel)', () => {
    expect(MODE_CAPABILITIES.patient.reportView).toBe(true);
    expect(MODE_CAPABILITIES.web.reportView).toBe(false);
    expect(MODE_CAPABILITIES.desktop.reportView).toBe(false);
  });

  it('mode labels are the declared UI names', () => {
    expect(MODE_LABELS).toEqual({
      web: 'VIARA Web Viewer',
      desktop: 'VIARA Desktop Workstation',
      patient: 'VIARA Patient Viewer',
    });
  });
});

describe('guardAction', () => {
  it('allows everything the matrix allows (all modes x all capabilities)', () => {
    for (const mode of VIEWER_MODES) {
      for (const action of MODE_CAPABILITY_KEYS) {
        const result = guardAction(mode, action);
        if (MODE_CAPABILITIES[mode][action]) {
          expect(result).toEqual({ allowed: true });
        } else {
          expect(result.allowed).toBe(false);
        }
      }
    }
  });

  it('refuses every patient-denied capability with a non-empty reason', () => {
    for (const action of PATIENT_REFUSED) {
      const result = guardAction('patient', action);
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason.length).toBeGreaterThan(0);
        expect(result.reason).toContain('Patient mode');
        expect(result.reason).toContain('read-only');
      }
    }
  });

  it('patient measure refusal names the action', () => {
    const result = guardAction('patient', 'measure');
    expect(result).toEqual({
      allowed: false,
      reason: 'Patient mode is read-only: measurements is not available in the Patient Viewer.',
    });
  });

  it('patient local-file-import refusal names the action', () => {
    const result = guardAction('patient', 'localFileImport');
    expect(result).toEqual({
      allowed: false,
      reason:
        'Patient mode is read-only: local file import is not available in the Patient Viewer.',
    });
  });

  it('patient persistence refusal names the action', () => {
    const result = guardAction('patient', 'persistence');
    expect(result).toEqual({
      allowed: false,
      reason:
        'Patient mode is read-only: saving annotations is not available in the Patient Viewer.',
    });
  });

  it('patient mpr3d refusal names the action', () => {
    const result = guardAction('patient', 'mpr3d');
    expect(result).toEqual({
      allowed: false,
      reason: 'Patient mode is read-only: MPR/3D is not available in the Patient Viewer.',
    });
  });

  it('refuses each B-17 call-site action in patient mode (App.tsx call sites)', () => {
    // AUD-06/SEC-08: guardAction must be present at every one of
    // these App.tsx call sites — handleExportPng, handleAddMeasurement,
    // handleViewModeChange, importFiles. This pins the guard decision
    // each site relies on; the headless modes-check (M-c) additionally
    // exercises the measure attempt through the real patient shell.
    const callSites: Array<[string, ModeAction]> = [
      ['handleExportPng', 'pngExport'],
      ['handleAddMeasurement (distance/angle/point/text)', 'measure'],
      ['handleAddMeasurement (ellipse/rect ROI)', 'roiAnnotate'],
      ['handleViewModeChange (MPR/3D)', 'mpr3d'],
      ['importFiles', 'localFileImport'],
    ];
    for (const [site, action] of callSites) {
      const result = guardAction('patient', action);
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toContain('Patient mode is read-only');
      }
      // ...and each is allowed in web mode (the guard is mode-scoped,
      // not a blanket refusal).
      expect(guardAction('web', action)).toEqual({ allowed: true });
    }
  });

  it('reportView refusal says it is not built yet, in web and desktop', () => {
    for (const mode of ['web', 'desktop'] as ViewerMode[]) {
      const result = guardAction(mode, 'reportView');
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toContain('not available');
        expect(result.reason).toContain('no report panel exists');
      }
    }
    expect(guardAction('patient', 'reportView')).toEqual({ allowed: true });
  });

  it('allows patient view-only actions', () => {
    for (const action of PATIENT_ALLOWED) {
      expect(guardAction('patient', action)).toEqual({ allowed: true });
    }
  });

  it('allows web and desktop everything except reportView', () => {
    for (const mode of ['web', 'desktop'] as ViewerMode[]) {
      for (const action of MODE_CAPABILITY_KEYS) {
        if (action === 'reportView') {
          expect(guardAction(mode, action).allowed).toBe(false);
        } else {
          expect(guardAction(mode, action)).toEqual({ allowed: true });
        }
      }
    }
  });
});

describe('auditModeField / isReadOnlyMode', () => {
  it('returns the mode string itself for audit stamping', () => {
    expect(auditModeField('web')).toBe('web');
    expect(auditModeField('desktop')).toBe('desktop');
    expect(auditModeField('patient')).toBe('patient');
  });

  it('isReadOnlyMode is true only for patient', () => {
    expect(isReadOnlyMode('patient')).toBe(true);
    expect(isReadOnlyMode('web')).toBe(false);
    expect(isReadOnlyMode('desktop')).toBe(false);
  });
});
