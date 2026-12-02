// @vitest-environment jsdom
/**
 * Toolbar.test.tsx — Wave 3 A3-10 component tests.
 *
 * Toolbar is the highest-risk wiring surface in the stack view: every
 * tool, transform, cine and layout action is a prop callback, and a
 * dropped handler (wrong prop, stale closure) is invisible to the
 * lib-level unit tests. These tests render the real Toolbar under
 * jsdom (react-dom/client, same pattern as ErrorBoundary.test.tsx)
 * and click each control, asserting the exact handler call.
 * The MPR measurement-disable rule (A4-02) is pinned here too.
 */
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import Toolbar, { type LayoutId, type ViewMode } from './Toolbar';
import type { ActiveTool, Voi } from './Viewport';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function renderInto(container: HTMLElement, node: React.ReactNode) {
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return root;
}

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype,
    'value',
  )?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

interface ToolbarHarness {
  container: HTMLElement;
  onToolChange: ReturnType<typeof vi.fn<(tool: ActiveTool) => void>>;
  onVoiChange: ReturnType<typeof vi.fn<(voi: Voi) => void>>;
  onInvertChange: ReturnType<typeof vi.fn<(invert: boolean) => void>>;
  onCineToggle: ReturnType<typeof vi.fn<() => void>>;
  onCineFpsChange: ReturnType<typeof vi.fn<(fps: number) => void>>;
  onClearMeasurements: ReturnType<typeof vi.fn<() => void>>;
  onLayoutChange: ReturnType<typeof vi.fn<(layout: LayoutId) => void>>;
  onViewModeChange: ReturnType<typeof vi.fn<(mode: ViewMode) => void>>;
  onRotate: ReturnType<typeof vi.fn<(degrees: number) => void>>;
  onFlipH: ReturnType<typeof vi.fn<() => void>>;
  onFlipV: ReturnType<typeof vi.fn<() => void>>;
  onProtocolChange: ReturnType<typeof vi.fn<(id: string) => void>>;
}

function renderToolbar(opts: {
  activeTool?: ActiveTool;
  viewMode?: ViewMode;
  hasImages?: boolean;
  mprAvailable?: boolean;
  invert?: boolean;
  cinePlaying?: boolean;
  cineFps?: number;
  layout?: LayoutId;
  voi?: Voi;
} = {}): ToolbarHarness {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const h: ToolbarHarness = {
    container,
    onToolChange: vi.fn<(tool: ActiveTool) => void>(),
    onVoiChange: vi.fn<(voi: Voi) => void>(),
    onInvertChange: vi.fn<(invert: boolean) => void>(),
    onCineToggle: vi.fn<() => void>(),
    onCineFpsChange: vi.fn<(fps: number) => void>(),
    onClearMeasurements: vi.fn<() => void>(),
    onLayoutChange: vi.fn<(layout: LayoutId) => void>(),
    onViewModeChange: vi.fn<(mode: ViewMode) => void>(),
    onRotate: vi.fn<(degrees: number) => void>(),
    onFlipH: vi.fn<() => void>(),
    onFlipV: vi.fn<() => void>(),
    onProtocolChange: vi.fn<(id: string) => void>(),
  };
  renderInto(
    container,
    <Toolbar
      activeTool={opts.activeTool ?? 'windowlevel'}
      onToolChange={h.onToolChange}
      voi={opts.voi ?? { windowWidth: 400, windowCenter: 40 }}
      onVoiChange={h.onVoiChange}
      invert={opts.invert ?? false}
      onInvertChange={h.onInvertChange}
      cinePlaying={opts.cinePlaying ?? false}
      onCineToggle={h.onCineToggle}
      cineFps={opts.cineFps ?? 8}
      onCineFpsChange={h.onCineFpsChange}
      onClearMeasurements={h.onClearMeasurements}
      hasImages={opts.hasImages ?? true}
      layout={opts.layout ?? '1x1'}
      onLayoutChange={h.onLayoutChange}
      viewMode={opts.viewMode ?? 'stack'}
      onViewModeChange={h.onViewModeChange}
      mprAvailable={opts.mprAvailable ?? true}
      onRotate={h.onRotate}
      onFlipH={h.onFlipH}
      onFlipV={h.onFlipV}
      onProtocolChange={h.onProtocolChange}
    />,
  );
  return h;
}

function clickButton(container: HTMLElement, ariaLabel: string): HTMLButtonElement {
  const btn = container.querySelector(`button[aria-label="${ariaLabel}"]`) as HTMLButtonElement | null;
  expect(btn, `button[aria-label="${ariaLabel}"]`).not.toBeNull();
  act(() => {
    btn!.click();
  });
  return btn!;
}

describe('Toolbar — A3-10', () => {
  it('tool buttons call onToolChange with the tool id; the active tool carries the active class', () => {
    const h = renderToolbar({ activeTool: 'measure' });
    const measure = h.container.querySelector('button[aria-label="Measure"]') as HTMLButtonElement;
    expect(measure.className).toContain('active');
    clickButton(h.container, 'Zoom');
    expect(h.onToolChange).toHaveBeenCalledWith('zoom');
    clickButton(h.container, 'Angle');
    expect(h.onToolChange).toHaveBeenCalledWith('angle');
    clickButton(h.container, 'Ellipse ROI');
    expect(h.onToolChange).toHaveBeenCalledWith('roiEllipse');
    clickButton(h.container, 'WW / WL');
    expect(h.onToolChange).toHaveBeenCalledWith('windowlevel');
    document.body.removeChild(h.container);
  });

  it('measurement tools are disabled in MPR mode with the exact reason; view tools stay enabled', () => {
    const h = renderToolbar({ viewMode: 'mpr' });
    const measure = h.container.querySelector('button[aria-label="Measure"]') as HTMLButtonElement;
    expect(measure.disabled).toBe(true);
    expect(measure.title).toBe(
      'Stack measurement tools are not available on MPR planes — use the MPR Measure toggle for distances on reformatted planes, or the stack view for full measurements.',
    );
    const zoom = h.container.querySelector('button[aria-label="Zoom"]') as HTMLButtonElement;
    expect(zoom.disabled).toBe(false);
    act(() => {
      measure.click();
    });
    expect(h.onToolChange).not.toHaveBeenCalled();
    document.body.removeChild(h.container);
  });

  it('all tool buttons are disabled without images', () => {
    const h = renderToolbar({ hasImages: false });
    const measure = h.container.querySelector('button[aria-label="Measure"]') as HTMLButtonElement;
    expect(measure.disabled).toBe(true);
    act(() => {
      measure.click();
    });
    expect(h.onToolChange).not.toHaveBeenCalled();
    document.body.removeChild(h.container);
  });

  it('layout and view-mode buttons call their handlers; MPR is disabled when unavailable', () => {
    const h = renderToolbar({ layout: '1x1', mprAvailable: false });
    clickButton(h.container, '2×2');
    expect(h.onLayoutChange).toHaveBeenCalledWith('2x2');
    const mpr = [...h.container.querySelectorAll('button')].find((b) => b.textContent === 'MPR') as HTMLButtonElement;
    expect(mpr.disabled).toBe(true);
    act(() => {
      mpr.click();
    });
    expect(h.onViewModeChange).not.toHaveBeenCalled();
    const stack = [...h.container.querySelectorAll('button')].find((b) => b.textContent === 'Stack') as HTMLButtonElement;
    act(() => {
      stack.click();
    });
    expect(h.onViewModeChange).toHaveBeenCalledWith('stack');
    document.body.removeChild(h.container);
  });

  it('transform buttons call rotate/flip/invert handlers', () => {
    const h = renderToolbar();
    clickButton(h.container, '⟲ 90°');
    expect(h.onRotate).toHaveBeenCalledWith(-90);
    clickButton(h.container, '⟳ 90°');
    expect(h.onRotate).toHaveBeenCalledWith(90);
    clickButton(h.container, 'Flip H');
    expect(h.onFlipH).toHaveBeenCalledTimes(1);
    clickButton(h.container, 'Flip V');
    expect(h.onFlipV).toHaveBeenCalledTimes(1);
    clickButton(h.container, 'Invert');
    expect(h.onInvertChange).toHaveBeenCalledWith(true);
    document.body.removeChild(h.container);
  });

  it('cine toggle, cine speed and clear-measurements call their handlers', () => {
    const h = renderToolbar({ cineFps: 8 });
    clickButton(h.container, '▶ Cine');
    expect(h.onCineToggle).toHaveBeenCalledTimes(1);
    const fps = h.container.querySelector('select[aria-label="Cine speed"]') as HTMLSelectElement;
    setValue(fps, '16');
    expect(h.onCineFpsChange).toHaveBeenCalledWith(16);
    clickButton(h.container, 'Clear measures');
    expect(h.onClearMeasurements).toHaveBeenCalledTimes(1);
    document.body.removeChild(h.container);
  });

  it('window preset buttons apply the preset VOI in one click (P2 T7)', () => {
    const h = renderToolbar();
    // P2 (v0.2.0) — the preset <select> (two clicks: open + pick) was
    // replaced by one button per preset inside the window/Cine popover,
    // so a preset apply is toggle (1) + button (2) = 2 clicks. The
    // button carries the preset name; the full WW/WL is its title.
    const bone = h.container.querySelector(
      'button[aria-label="Window preset: Bone (2000/500)"]',
    ) as HTMLButtonElement;
    expect(bone).not.toBeNull();
    expect(bone.textContent).toBe('Bone');
    expect(bone.title).toBe('Bone (2000/500)');
    bone.click();
    expect(h.onVoiChange).toHaveBeenCalledWith({ windowWidth: 2000, windowCenter: 500 });
    document.body.removeChild(h.container);
  });
});

describe('Toolbar — A4-09 labels toggle', () => {
  function renderWithLabels(labelsVisible: boolean): HTMLElement {
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderInto(
      container,
      <Toolbar
        activeTool="windowlevel"
        onToolChange={() => {}}
        voi={{ windowWidth: 400, windowCenter: 40 }}
        onVoiChange={() => {}}
        invert={false}
        onInvertChange={() => {}}
        cinePlaying={false}
        onCineToggle={() => {}}
        cineFps={8}
        onCineFpsChange={() => {}}
        onClearMeasurements={() => {}}
        hasImages
        layout="1x1"
        onLayoutChange={() => {}}
        viewMode="stack"
        onViewModeChange={() => {}}
        mprAvailable
        onRotate={() => {}}
        onFlipH={() => {}}
        onFlipV={() => {}}
        labelsVisible={labelsVisible}
        onLabelsToggle={() => {}}
      />,
    );
    return container;
  }

  it('labels off (default): tool buttons are icon-only, no group captions', () => {
    const container = renderWithLabels(false);
    const measure = container.querySelector('button[aria-label="Measure"]') as HTMLButtonElement;
    expect(measure.querySelector('.tool-label')).toBeNull();
    expect(container.querySelector('.toolbar-group-caption')).toBeNull();
    document.body.removeChild(container);
  });

  it('labels on: tool buttons show their short label and groups show captions', () => {
    const container = renderWithLabels(true);
    const measure = container.querySelector('button[aria-label="Measure"]') as HTMLButtonElement;
    expect(measure.querySelector('.tool-label')?.textContent).toBe('Measure');
    const captions = [...container.querySelectorAll('.toolbar-group-caption')].map((c) => c.textContent);
    expect(captions).toContain('Measure');
    expect(captions).toContain('Layout');
    document.body.removeChild(container);
  });

  it('the Labels toggle button calls onLabelsToggle and reports its state', () => {
    const onLabelsToggle = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderInto(
      container,
      <Toolbar
        activeTool="windowlevel"
        onToolChange={() => {}}
        voi={{ windowWidth: 400, windowCenter: 40 }}
        onVoiChange={() => {}}
        invert={false}
        onInvertChange={() => {}}
        cinePlaying={false}
        onCineToggle={() => {}}
        cineFps={8}
        onCineFpsChange={() => {}}
        onClearMeasurements={() => {}}
        hasImages
        layout="1x1"
        onLayoutChange={() => {}}
        viewMode="stack"
        onViewModeChange={() => {}}
        mprAvailable
        onRotate={() => {}}
        onFlipH={() => {}}
        onFlipV={() => {}}
        labelsVisible={false}
        onLabelsToggle={onLabelsToggle}
      />,
    );
    const toggle = container.querySelector('button[aria-label="Toggle tool labels"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    act(() => {
      toggle.click();
    });
    expect(onLabelsToggle).toHaveBeenCalledTimes(1);
    document.body.removeChild(container);
  });
});
