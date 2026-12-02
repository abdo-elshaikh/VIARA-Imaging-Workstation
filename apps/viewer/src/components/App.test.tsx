// @vitest-environment jsdom
/**
 * App.test.tsx — Wave 3 A3-10 component tests (App shell wiring).
 *
 * The full App DOES mount under jsdom (react-dom/client, same
 * pattern as ErrorBoundary.test.tsx) — the shell, panels and toolbar
 * all render — but Cornerstone cannot initialise there (no Worker,
 * no canvas context), so the mount shows the graceful
 * 'Init failed: Worker is not defined' banner instead of
 * 'Viewer ready', and no image ever renders. What CAN be tested
 * here is the shell wiring around the import pipeline and the
 * toolbar: a real 5-file phantom import through the file input
 * (parseDicomFile is pure JS and works in jsdom once the missing
 * Blob.arrayBuffer is polyfilled from FileReader — a
 * test-environment gap, documented in the test), the study landing
 * in state ('Slice 1 / 5', study panel, cache count), tool arming
 * after import, view-mode switching, and close-all clearing state.
 * Image rendering, measurement drawing, MPR viewports and the
 * browser-only paths stay covered by the headless harnesses.
 *
 * Each test pins a handler call or a state transition; the mutation
 * check (wave report) removes the file-input import call and
 * confirms the import test fails.
 */
import { describe, expect, it } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import App from '../App';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const PHANTOM_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../datasets/synthetic-ct-phantom',
);

function renderInto(container: HTMLElement, node: React.ReactNode): Root {
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return root;
}

/** jsdom's Blob has no arrayBuffer() — polyfill it from FileReader for this file only. */
function installBlobArrayBufferPolyfill(): () => void {
  const blobProto = Blob.prototype as unknown as Record<string, unknown>;
  const orig = blobProto.arrayBuffer;
  blobProto.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
  return () => {
    if (orig === undefined) delete blobProto.arrayBuffer;
    else blobProto.arrayBuffer = orig;
  };
}

function phantomFiles(): File[] {
  return [1, 2, 3, 4, 5].map((n) => {
    const buf = fs.readFileSync(path.join(PHANTOM_DIR, `IM-000${n}.dcm`));
    return new File([new Uint8Array(buf)], `IM-000${n}.dcm`);
  });
}

async function mountApp(): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = renderInto(container, <App />);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1000));
  });
  return { container, root };
}

async function importPhantom(container: HTMLElement): Promise<void> {
  const input = container.querySelector('input[type=file]') as HTMLInputElement;
  expect(input).not.toBeNull();
  // jsdom has no DataTransfer global: install the File array as the
  // input's files (App only spreads e.target.files, so an array works).
  Object.defineProperty(input, 'files', { value: phantomFiles(), configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if ((container.textContent ?? '').includes('Slice 1 / 5')) break;
    }
  });
}

function clickButton(container: HTMLElement, ariaLabel: string): HTMLButtonElement {
  const btn = container.querySelector(`button[aria-label="${ariaLabel}"]`) as HTMLButtonElement | null;
  expect(btn, `button[aria-label="${ariaLabel}"]`).not.toBeNull();
  act(() => {
    btn!.click();
  });
  return btn!;
}

describe('App shell — A3-10', () => {
  it('mounts in jsdom: shell renders, Cornerstone init fails gracefully (no Worker)', async () => {
    const { container, root } = await mountApp();
    // Wave 2 design pass — Figma header lockup is two lines now:
    // "VIARA" over "IMAGING WORKSTATION" (separate spans, so the
    // single-line legacy string no longer appears in textContent).
    expect(container.textContent).toContain('VIARA');
    expect(container.textContent).toContain('IMAGING WORKSTATION');
    expect(container.textContent).toContain('Init failed: Worker is not defined');
    expect(container.querySelector('input[type=file]')).not.toBeNull();
    expect(container.textContent).toContain('Cache 0.0 MB / 512 MB · 0 images');
    act(() => root.unmount());
    document.body.removeChild(container);
  }, 30000);

  it('a real 5-file phantom import lands in state: Slice 1 / 5, study panel, cache 1 image', async () => {
    const restore = installBlobArrayBufferPolyfill();
    try {
      const { container, root } = await mountApp();
      await importPhantom(container);
      expect(container.textContent).toContain('Slice 1 / 5');
      expect(container.textContent).toContain('Phantom^Test');
      // Wave 2 design pass — Figma header shows the STUDY count
      // ("Viewer ready · 1 study"), which supersedes the transient
      // imported-file count once studies exist (A4-10's "5 file(s)"
      // form only shows pre-import now). The count is still shown.
      expect(container.textContent).toContain('1 study');
      // The first image is recorded at auto-select time (A5-05:
      // the landed frame, not a transient navigation).
      expect(container.textContent).toContain('Cache 0.1 MB / 512 MB · 1 images');
      act(() => root.unmount());
      document.body.removeChild(container);
    } finally {
      restore();
    }
  }, 90000);

  it('after import the Measure tool arms and the view mode switches to MPR', async () => {
    const restore = installBlobArrayBufferPolyfill();
    try {
      const { container, root } = await mountApp();
      await importPhantom(container);
      const measure = clickButton(container, 'Measure');
      expect(measure.disabled).toBe(false);
      expect(measure.className).toContain('active');
      const zoom = clickButton(container, 'Zoom');
      expect(zoom.className).toContain('active');
      expect(measure.className).not.toContain('active');
      // 5 slices, so MPR is available: switching view mode arms it.
      const mpr = [...container.querySelectorAll('button')].find((b) => b.textContent === 'MPR') as HTMLButtonElement;
      expect(mpr.disabled).toBe(false);
      act(() => {
        mpr.click();
      });
      expect(mpr.className).toContain('active');
      act(() => root.unmount());
      document.body.removeChild(container);
    } finally {
      restore();
    }
  }, 90000);

  it('Close all clears the study and the cache count', async () => {
    const restore = installBlobArrayBufferPolyfill();
    try {
      const { container, root } = await mountApp();
      await importPhantom(container);
      expect(container.textContent).toContain('Slice 1 / 5');
      const closeAll = [...container.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Close all'),
      ) as HTMLButtonElement;
      expect(closeAll).toBeDefined();
      act(() => {
        closeAll.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 500));
      });
      expect(container.textContent).toContain('No study loaded');
      expect(container.textContent).toContain('Cache 0.0 MB / 512 MB · 0 images');
      act(() => root.unmount());
      document.body.removeChild(container);
    } finally {
      restore();
    }
  }, 90000);
});
