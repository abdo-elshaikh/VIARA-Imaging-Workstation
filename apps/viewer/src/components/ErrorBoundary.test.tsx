// @vitest-environment jsdom
/**
 * ErrorBoundary.test.tsx — Wave 2 A5-03 unit tests.
 *
 * Before this fix there was no error boundary anywhere: a render-time
 * throw unmounted the whole app with no fallback UI and no recovery.
 * These tests throw inside a child and assert the boundary renders
 * an actionable fallback (with Try again / Reload / Close study),
 * calls onError, and recovers when the child stops throwing.
 */
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import ErrorBoundary from '../components/ErrorBoundary';

// Tell React this is an act()-capable test environment (jsdom).
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function renderInto(container: HTMLElement, node: React.ReactNode): Root {
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return root;
}

function Thrower({ message }: { message: string }): never {
  throw new Error(message);
}

describe('ErrorBoundary — A5-03', () => {
  it('renders the fallback with the label and the error message, and calls onError', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onError = vi.fn();
    // React logs the caught error to console.error; silence it for
    // this test so the failure output stays readable.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderInto(
        container,
        <ErrorBoundary label="Viewport 1" onError={onError}>
          <Thrower message="boom in the viewport" />
        </ErrorBoundary>,
      );
      const fallback = container.querySelector('[data-testid="error-boundary"]');
      expect(fallback).not.toBeNull();
      expect(fallback?.getAttribute('role')).toBe('alert');
      expect(fallback?.textContent).toContain('Something went wrong in Viewport 1.');
      expect(fallback?.textContent).toContain('boom in the viewport');
      expect(onError).toHaveBeenCalledTimes(1);
      expect((onError.mock.calls[0]?.[0] as Error).message).toBe('boom in the viewport');
      // Recovery actions are present.
      expect(fallback?.textContent).toContain('Try again');
      expect(fallback?.textContent).toContain('Reload viewer');
      expect(fallback?.textContent).not.toContain('Close study');
    } finally {
      spy.mockRestore();
      container.remove();
    }
  });

  it('shows Close study only when onCloseStudy is supplied, and calls it', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const onCloseStudy = vi.fn();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderInto(
        container,
        <ErrorBoundary label="the viewer" onCloseStudy={onCloseStudy}>
          <Thrower message="boom" />
        </ErrorBoundary>,
      );
      const button = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent === 'Close study',
      );
      expect(button).toBeDefined();
      act(() => {
        button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(onCloseStudy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      container.remove();
    }
  });

  it('Try again re-renders the child once it stops throwing', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let shouldThrow = true;
      const MaybeThrower = (): React.ReactNode =>
        shouldThrow ? <Thrower message="first render fails" /> : <span>recovered</span>;
      const root = renderInto(
        container,
        <ErrorBoundary label="Viewport 1">
          <MaybeThrower />
        </ErrorBoundary>,
      );
      expect(container.querySelector('[data-testid="error-boundary"]')).not.toBeNull();
      shouldThrow = false;
      const retry = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent === 'Try again',
      );
      expect(retry).toBeDefined();
      act(() => {
        retry?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      // Re-render with the fixed child: the fallback is gone.
      act(() => {
        root.render(
          <ErrorBoundary label="Viewport 1">
            <MaybeThrower />
          </ErrorBoundary>,
        );
      });
      expect(container.querySelector('[data-testid="error-boundary"]')).toBeNull();
      expect(container.textContent).toContain('recovered');
    } finally {
      spy.mockRestore();
      container.remove();
    }
  });

  it('a healthy child renders normally (no fallback)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    try {
      renderInto(
        container,
        <ErrorBoundary label="Viewport 1">
          <span>healthy content</span>
        </ErrorBoundary>,
      );
      expect(container.querySelector('[data-testid="error-boundary"]')).toBeNull();
      expect(container.textContent).toContain('healthy content');
    } finally {
      container.remove();
    }
  });
});
