// @vitest-environment jsdom
/**
 * MprPlaneControls.test.tsx — Wave 3 A3-10 component tests.
 *
 * The per-plane MPR controls (plane slider, projection select, slab,
 * WW/WL) were extracted verbatim from MprView.tsx into the
 * presentational MprPlaneControls component so their wiring can be
 * tested in Vitest: the full MprView only renders these controls in
 * its `ready` phase (live Cornerstone/WebGL viewport), which cannot
 * mount in jsdom. The ready-phase integration stays covered by the
 * headless milestone-d check (D4) and wave3-check W3-02.
 *
 * Each test pins a handler call (or its absence for invalid input);
 * the mutation check (wave report) removes one handler call and
 * confirms the test fails.
 */
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import MprPlaneControls from './MprPlaneControls';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function renderInto(container: HTMLElement, node: React.ReactNode) {
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return root;
}

/** Set an input/select value the way React's onChange observes it.
 *  Text/number/range inputs listen to 'input'; selects listen to
 *  'change' — dispatch both so the helper works for either. */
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

function renderControls() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const onPlaneJump = vi.fn();
  const onProjectionChange = vi.fn();
  const onSlabChange = vi.fn();
  const onVoiChange = vi.fn();
  renderInto(
    container,
    <MprPlaneControls
      plane="axial"
      planeTitle="Axial"
      ready
      count={24}
      index={12}
      projectionMode="slice"
      slabMm={10}
      voi={{ windowWidth: 400, windowCenter: 40 }}
      onPlaneJump={onPlaneJump}
      onProjectionChange={onProjectionChange}
      onSlabChange={onSlabChange}
      onVoiChange={onVoiChange}
    />,
  );
  return { container, onPlaneJump, onProjectionChange, onSlabChange, onVoiChange };
}

describe('MprPlaneControls — A3-10', () => {
  it('projection select calls onProjectionChange with the plane and mode', () => {
    const { container, onProjectionChange } = renderControls();
    const select = container.querySelector('select[aria-label="Axial projection"]') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.value).toBe('slice');
    setValue(select, 'mip');
    expect(onProjectionChange).toHaveBeenCalledTimes(1);
    expect(onProjectionChange).toHaveBeenCalledWith('axial', 'mip');
    document.body.removeChild(container);
  });

  it('slab input is disabled in slice mode and enabled for MIP; a valid value calls onSlabChange', () => {
    const { container } = renderControls();
    const slab = container.querySelector('input[aria-label="Axial slab thickness in mm"]') as HTMLInputElement;
    expect(slab.disabled).toBe(true);
    document.body.removeChild(container);
    // Fresh instance in MIP mode: the slab input enables.
    const container3 = document.createElement('div');
    document.body.appendChild(container3);
    const onSlab3 = vi.fn();
    renderInto(
      container3,
      <MprPlaneControls
        plane="axial"
        planeTitle="Axial"
        ready
        count={24}
        index={12}
        projectionMode="mip"
        slabMm={10}
        voi={{ windowWidth: 400, windowCenter: 40 }}
        onPlaneJump={() => {}}
        onProjectionChange={() => {}}
        onSlabChange={onSlab3}
        onVoiChange={() => {}}
      />,
    );
    const slab3 = container3.querySelector('input[aria-label="Axial slab thickness in mm"]') as HTMLInputElement;
    expect(slab3.disabled).toBe(false);
    setValue(slab3, '24');
    expect(onSlab3).toHaveBeenCalledTimes(1);
    expect(onSlab3).toHaveBeenCalledWith('axial', 24);
    document.body.removeChild(container3);
  });

  it('slab input ignores non-positive and non-numeric values', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onSlabChange = vi.fn();
    renderInto(
      container,
      <MprPlaneControls
        plane="axial"
        planeTitle="Axial"
        ready
        count={24}
        index={12}
        projectionMode="mip"
        slabMm={10}
        voi={{ windowWidth: 400, windowCenter: 40 }}
        onPlaneJump={() => {}}
        onProjectionChange={() => {}}
        onSlabChange={onSlabChange}
        onVoiChange={() => {}}
      />,
    );
    const slab = container.querySelector('input[aria-label="Axial slab thickness in mm"]') as HTMLInputElement;
    setValue(slab, '0');
    setValue(slab, '-5');
    setValue(slab, 'abc');
    expect(onSlabChange).not.toHaveBeenCalled();
    document.body.removeChild(container);
  });

  it('plane slider calls onPlaneJump; WW/WL call onVoiChange with the merged VOI', () => {
    const { container, onPlaneJump, onVoiChange } = renderControls();
    const slider = container.querySelector('input[aria-label="Axial plane slider"]') as HTMLInputElement;
    setValue(slider, '18');
    expect(onPlaneJump).toHaveBeenCalledWith('axial', 18);
    const ww = container.querySelector('input[aria-label="Axial window width"]') as HTMLInputElement;
    setValue(ww, '500');
    expect(onVoiChange).toHaveBeenCalledWith('axial', { windowWidth: 500, windowCenter: 40 });
    const wl = container.querySelector('input[aria-label="Axial window level"]') as HTMLInputElement;
    setValue(wl, '-20');
    expect(onVoiChange).toHaveBeenCalledWith('axial', { windowWidth: 400, windowCenter: -20 });
    document.body.removeChild(container);
  });

  it('WW ignores zero/negative values; WL accepts negatives', () => {
    const { container, onVoiChange } = renderControls();
    const ww = container.querySelector('input[aria-label="Axial window width"]') as HTMLInputElement;
    setValue(ww, '0');
    setValue(ww, '-10');
    expect(onVoiChange).not.toHaveBeenCalled();
    document.body.removeChild(container);
  });

  it('all controls are disabled when not ready; the plane slider is disabled when count is 0', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderInto(
      container,
      <MprPlaneControls
        plane="coronal"
        planeTitle="Coronal"
        ready={false}
        count={0}
        index={-1}
        projectionMode="slice"
        slabMm={10}
        voi={{ windowWidth: 400, windowCenter: 40 }}
        onPlaneJump={() => {}}
        onProjectionChange={() => {}}
        onSlabChange={() => {}}
        onVoiChange={() => {}}
      />,
    );
    const disabled = [...container.querySelectorAll('input, select')].map(
      (el) => (el as HTMLInputElement).disabled,
    );
    expect(disabled.length).toBe(5);
    expect(disabled.every(Boolean)).toBe(true);
    document.body.removeChild(container);
  });
});
