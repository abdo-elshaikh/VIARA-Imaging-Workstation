// @vitest-environment jsdom
/**
 * PatientView.test.tsx — Wave 3 A3-10 component tests.
 *
 * The Patient Viewer shell is the read-only enforcement surface:
 * measurement (and every other staff-only action) must be refused
 * in code, not just hidden. These tests render the real PatientView
 * under jsdom (react-dom/client, same pattern as
 * ErrorBoundary.test.tsx) and drive the attempt surface, navigation,
 * key images, report view, load cancel/retry and scope refusal.
 * The live-launch integration stays covered by the headless
 * modes-check (patient legs) and wave2-check W2-06.
 */
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import PatientView, { type PatientViewProps } from './PatientView';
import type { LaunchRequest } from '../lib/launch';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function renderInto(container: HTMLElement, node: React.ReactNode) {
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return root;
}

const LAUNCH = {
  token: 'test-token',
  studyInstanceUID: '1.2.3',
  studyInstanceUIDs: ['1.2.3'],
  expiresAtSeconds: Math.floor(Date.now() / 1000) + 3600,
} as unknown as LaunchRequest;

function renderPatientView(props: Partial<PatientViewProps> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const onFrameChange = vi.fn();
  const onToolChange = vi.fn();
  const onVoiChange = vi.fn();
  const onRestrictedAttempt = vi.fn();
  const onShowKeyImage = vi.fn();
  const onCancelLoading = vi.fn();
  const onRetryLoad = vi.fn();
  renderInto(
    container,
    <PatientView
      launch={LAUNCH}
      studyUID="1.2.3"
      frameCount={5}
      frameIndex={0}
      onFrameChange={onFrameChange}
      voi={{ windowWidth: 400, windowCenter: 40 }}
      onVoiChange={onVoiChange}
      activeTool="windowlevel"
      onToolChange={onToolChange}
      onRestrictedAttempt={onRestrictedAttempt}
      onShowKeyImage={onShowKeyImage}
      onCancelLoading={onCancelLoading}
      onRetryLoad={onRetryLoad}
      {...props}
    >
      <div>viewport-stub</div>
    </PatientView>,
  );
  return {
    container,
    onFrameChange,
    onToolChange,
    onVoiChange,
    onRestrictedAttempt,
    onShowKeyImage,
    onCancelLoading,
    onRetryLoad,
  };
}

function buttonWithText(container: HTMLElement, text: string): HTMLButtonElement {
  const btn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;
  expect(btn, `button containing "${text}"`).toBeDefined();
  return btn!;
}

describe('PatientView — A3-10', () => {
  it('renders the bilingual shell and the viewport children when in scope', () => {
    const { container } = renderPatientView();
    expect(container.textContent).toContain('عارض المريض / Patient Viewer');
    expect(container.textContent).toContain('viewport-stub');
    document.body.removeChild(container);
  });

  it('Measure attempt is refused in code: visible refusal + onRestrictedAttempt, no tool armed', () => {
    const { container, onRestrictedAttempt, onToolChange } = renderPatientView();
    expect(container.querySelector('[data-testid="patient-refusal"]')).toBeNull();
    const attempt = container.querySelector(
      '[data-testid="patient-attempt-measure"]',
    ) as HTMLButtonElement;
    expect(attempt).not.toBeNull();
    act(() => {
      attempt.click();
    });
    const refusal = container.querySelector('[data-testid="patient-refusal"]');
    expect(refusal).not.toBeNull();
    expect(refusal?.getAttribute('role')).toBe('alert');
    expect(refusal?.textContent).toContain('No measurement was created.');
    expect(onRestrictedAttempt).toHaveBeenCalledTimes(1);
    expect(onRestrictedAttempt.mock.calls[0][0]).toBe('measure');
    expect(typeof onRestrictedAttempt.mock.calls[0][1]).toBe('string');
    // The attempt never arms a measurement tool.
    expect(onToolChange).not.toHaveBeenCalled();
    document.body.removeChild(container);
  });

  it('renders no staff-only controls: no segmentation / registration / comparison / export', () => {
    const { container } = renderPatientView();
    const text = container.textContent ?? '';
    for (const word of ['Segment', 'Registration', 'Comparison', 'Export', 'Download', 'Threshold']) {
      expect(text).not.toContain(word);
    }
    // The only measure-adjacent control is the refusal attempt surface.
    const measureButtons = [...container.querySelectorAll('button')].filter((b) =>
      b.textContent?.includes('قياس'),
    );
    expect(measureButtons).toHaveLength(1);
    expect(measureButtons[0].getAttribute('data-testid')).toBe('patient-attempt-measure');
    document.body.removeChild(container);
  });

  it('Next / Previous navigate by one frame and clamp at the ends', () => {
    const h = renderPatientView({ frameIndex: 2 });
    act(() => {
      buttonWithText(h.container, 'التالي / Next').click();
    });
    expect(h.onFrameChange).toHaveBeenCalledWith(3);
    act(() => {
      buttonWithText(h.container, 'السابق / Previous').click();
    });
    expect(h.onFrameChange).toHaveBeenCalledWith(1);
    const prev = buttonWithText(h.container, 'السابق / Previous');
    expect(prev.disabled).toBe(false);
    document.body.removeChild(h.container);

    const first = renderPatientView({ frameIndex: 0 });
    const prevAtFirst = buttonWithText(first.container, 'السابق / Previous');
    expect(prevAtFirst.disabled).toBe(true);
    document.body.removeChild(first.container);
  });

  it('key images toggle, list, and jump via onShowKeyImage', () => {
    const keyImages = [
      { id: 'k1', studyInstanceUID: '1.2.3', frameNumber: 1, label: 'Key 1' },
      { id: 'k2', studyInstanceUID: '1.2.3', frameNumber: 3, label: 'Key 2' },
    ];
    const h = renderPatientView({ keyImages: keyImages as never });
    expect(h.container.querySelector('[data-testid="patient-key-image-list"]')).toBeNull();
    act(() => {
      buttonWithText(h.container, 'الصور الرئيسية / Key images').click();
    });
    const list = h.container.querySelector('[data-testid="patient-key-image-list"]');
    expect(list).not.toBeNull();
    expect(list?.textContent).toContain('Key 1');
    act(() => {
      buttonWithText(h.container, 'Key 2').click();
    });
    expect(h.onShowKeyImage).toHaveBeenCalledTimes(1);
    expect(h.onShowKeyImage.mock.calls[0][0]).toMatchObject({ id: 'k2' });
    document.body.removeChild(h.container);
  });

  it('report view shows shared text, or honestly says none is available', () => {
    const withReport = renderPatientView({ reportText: 'No acute findings.' });
    act(() => {
      buttonWithText(withReport.container, 'التقرير / Report').click();
    });
    expect(withReport.container.querySelector('[data-testid="patient-report-view"]')?.textContent).toContain(
      'No acute findings.',
    );
    document.body.removeChild(withReport.container);

    const withoutReport = renderPatientView({ reportText: null });
    act(() => {
      buttonWithText(withoutReport.container, 'التقرير / Report').click();
    });
    expect(withoutReport.container.querySelector('[data-testid="patient-report-view"]')?.textContent).toContain(
      'not available here yet',
    );
    document.body.removeChild(withoutReport.container);
  });

  it('loading shows Cancel; a load error shows Try again', () => {
    const loading = renderPatientView({ loading: true });
    expect(loading.container.querySelector('[data-testid="patient-loading"]')).not.toBeNull();
    act(() => {
      (loading.container.querySelector('[data-testid="patient-cancel-loading"]') as HTMLButtonElement).click();
    });
    expect(loading.onCancelLoading).toHaveBeenCalledTimes(1);
    document.body.removeChild(loading.container);

    const failed = renderPatientView({ loadError: 'fetch failed' });
    expect(failed.container.querySelector('[data-testid="patient-load-error"]')?.textContent).toContain(
      'fetch failed',
    );
    act(() => {
      (failed.container.querySelector('[data-testid="patient-retry-loading"]') as HTMLButtonElement).click();
    });
    expect(failed.onRetryLoad).toHaveBeenCalledTimes(1);
    document.body.removeChild(failed.container);
  });

  it('a null launch refuses the scope visibly and never renders the viewport children', () => {
    const { container } = renderPatientView({ launch: null });
    expect(container.querySelector('[data-testid="patient-scope-refusal"]')).not.toBeNull();
    expect(container.textContent).not.toContain('viewport-stub');
    document.body.removeChild(container);
  });

  it('Phase 4 (§12/T14) — the full non-diagnostic notice is visible in AR + EN', () => {
    const { container } = renderPatientView();
    const notice = container.querySelector('[data-testid="patient-non-diagnostic-notice"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('ENGINEERING PROTOTYPE — NOT FOR DIAGNOSTIC OR CLINICAL USE');
    expect(notice?.textContent).toContain('نموذج هندسي أولي — غير مخصص للتشخيص أو الاستخدام السريري');
    document.body.removeChild(container);
  });

  it('Phase 4 (§13) — study info + series selector list the launched study only', () => {
    const onSeriesChange = vi.fn();
    const h = renderPatientView({
      studyInfo: { modality: 'CT', studyDate: null, seriesCount: 2, totalImages: 6 },
      seriesOptions: [
        { uid: '1.2.main', label: 'Main series · 5 images', frames: 5 },
        { uid: '1.2.oblique', label: 'Oblique · 1 images', frames: 1 },
      ],
      activeSeriesUID: '1.2.main',
      onSeriesChange,
    });
    const info = h.container.querySelector('[data-testid="patient-study-info"]');
    expect(info?.textContent).toContain('CT');
    expect(info?.textContent).toContain('2 series');
    expect(info?.textContent).toContain('6 images');
    const select = h.container.querySelector(
      '[data-testid="patient-series-select"]',
    ) as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.options.length).toBe(2);
    expect(select.value).toBe('1.2.main');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(select, '1.2.oblique');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onSeriesChange).toHaveBeenCalledTimes(1);
    expect(onSeriesChange).toHaveBeenCalledWith('1.2.oblique');
    document.body.removeChild(h.container);
  });

  it('Phase 4 (§13) — series selector is disabled for a single-series study', () => {
    const h = renderPatientView({
      studyInfo: { modality: 'CT', studyDate: null, seriesCount: 1, totalImages: 5 },
      seriesOptions: [{ uid: '1.2.main', label: 'Main series · 5 images', frames: 5 }],
      activeSeriesUID: '1.2.main',
      onSeriesChange: vi.fn(),
    });
    const select = h.container.querySelector(
      '[data-testid="patient-series-select"]',
    ) as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.disabled).toBe(true);
    document.body.removeChild(h.container);
  });
});
