// @vitest-environment jsdom
/**
 * cornerstone.test.ts — Wave 2 A5-08 unit test for the WebGL
 * context-loss handler registration.
 *
 * attachWebglContextLossHandler (lib/cornerstone.ts) registers
 * capture-phase `webglcontextlost` / `webglcontextrestored`
 * listeners on a viewport container (the event does not bubble, so
 * capture is what makes the container see a loss on its child
 * canvas). This test dispatches synthetic events on a child canvas
 * and asserts the callbacks fire, that `preventDefault()` is called
 * on loss (so the context CAN be restored), and that cleanup
 * removes the listeners. Real context-loss behaviour (a GPU reset
 * actually blanking a canvas) is unverifiable headless — the
 * headless wave2-check dispatches the same synthetic events against
 * the live app and asserts the banner appears / clears.
 */
import { describe, expect, it, vi } from 'vitest';
import { attachWebglContextLossHandler } from './cornerstone';

describe('attachWebglContextLossHandler — A5-08', () => {
  it('fires onLost (with preventDefault) and onRestored for events on a child canvas', () => {
    const container = document.createElement('div');
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    document.body.appendChild(container);
    const onLost = vi.fn();
    const onRestored = vi.fn();
    try {
      const detach = attachWebglContextLossHandler(container, { onLost, onRestored });

      const lost = new Event('webglcontextlost', { cancelable: true });
      canvas.dispatchEvent(lost);
      expect(onLost).toHaveBeenCalledTimes(1);
      expect(lost.defaultPrevented).toBe(true);

      const restored = new Event('webglcontextrestored', { cancelable: true });
      canvas.dispatchEvent(restored);
      expect(onRestored).toHaveBeenCalledTimes(1);

      detach();
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      canvas.dispatchEvent(new Event('webglcontextrestored', { cancelable: true }));
      expect(onLost).toHaveBeenCalledTimes(1);
      expect(onRestored).toHaveBeenCalledTimes(1);
    } finally {
      container.remove();
    }
  });

  it('does not fire for events dispatched on an unrelated element', () => {
    const container = document.createElement('div');
    const other = document.createElement('div');
    document.body.appendChild(container);
    document.body.appendChild(other);
    const onLost = vi.fn();
    const onRestored = vi.fn();
    try {
      const detach = attachWebglContextLossHandler(container, { onLost, onRestored });
      other.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      expect(onLost).not.toHaveBeenCalled();
      detach();
    } finally {
      container.remove();
      other.remove();
    }
  });
});
