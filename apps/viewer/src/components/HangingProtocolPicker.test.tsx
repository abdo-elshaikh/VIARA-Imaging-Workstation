// @vitest-environment jsdom
/**
 * HangingProtocolPicker.test.tsx — Wave 4 A4-01 component tests.
 *
 * The 'session override' note must render ONLY when the current
 * protocol actually differs from the modality-resolved default
 * (isOverride). Before the fix it rendered unconditionally — in the
 * empty state and whenever the picked protocol happened to be the
 * modality default.
 */
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import HangingProtocolPicker from './HangingProtocolPicker';
import { listProtocols } from '../lib/hanging';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function renderPicker(isOverride: boolean): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <HangingProtocolPicker
        currentProtocolId="ct-2x2-mpr"
        protocols={listProtocols()}
        onSelect={vi.fn()}
        isOverride={isOverride}
      />,
    );
  });
  return container;
}

describe('HangingProtocolPicker — A4-01 override gating', () => {
  it('hides the session-override note when there is no override', () => {
    const container = renderPicker(false);
    expect(container.querySelector('.protocol-override-note')).toBeNull();
    document.body.removeChild(container);
  });

  it('shows the session-override note when the protocol overrides the modality default', () => {
    const container = renderPicker(true);
    const note = container.querySelector('.protocol-override-note');
    expect(note).not.toBeNull();
    expect(note?.textContent).toBe('session override');
    document.body.removeChild(container);
  });

  it('defaults to no note when isOverride is omitted', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <HangingProtocolPicker
          currentProtocolId="default-1x1"
          protocols={listProtocols()}
          onSelect={vi.fn()}
        />,
      );
    });
    expect(container.querySelector('.protocol-override-note')).toBeNull();
    document.body.removeChild(container);
  });
});
