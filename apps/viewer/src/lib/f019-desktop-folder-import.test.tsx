// @vitest-environment jsdom
/**
 * F-019 — End-to-end Renderer integration test for native Desktop folder import.
 *
 * Verifies inside real <App /> (?mode=desktop):
 *  1. Subscribes to window.viaraDesktop.onMenuOpenFolder on mount.
 *  2. Menu event -> invokes openDicomFolderFiles() -> reads real DICOM bytes via
 *     readDicomFile -> imports into App state ('Slice 1 / 5').
 *  3. User cancellation (openDicomFolderFiles returns null) is a clean no-op.
 *  4. Empty folder (0 valid DICOM files) surfaces an import error.
 *  5. Unmounting <App /> calls the unsubscribe function cleanly.
 */
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import App from '../App';
import type { DesktopBridge } from './desktopBridge';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const PHANTOM_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../datasets/synthetic-ct-phantom',
);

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

function renderInto(container: HTMLElement, node: React.ReactNode): Root {
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return root;
}

describe('F-019 — Desktop native folder-open menu integration', () => {
  it('imports real DICOM folder via onMenuOpenFolder, handles cancel/empty, and cleans up on unmount', async () => {
    const restorePolyfill = installBlobArrayBufferPolyfill();
    const origSearch = window.location.search;
    window.history.replaceState({}, '', '/?mode=desktop');

    const dicomPaths = fs
      .readdirSync(PHANTOM_DIR)
      .filter((f) => f.endsWith('.dcm'))
      .sort()
      .slice(0, 5)
      .map((f) => path.join(PHANTOM_DIR, f));

    let folderMenuCb: (() => void) | null = null;
    const unsubFiles = vi.fn();
    const unsubFolder = vi.fn();

    const openDicomFolderFiles = vi
      .fn()
      // Call 1: user cancels dialog
      .mockResolvedValueOnce(null)
      // Call 2: empty folder with 2 unsupported files skipped
      .mockResolvedValueOnce({
        folderPath: 'C:\\empty-folder',
        files: [],
        skippedUnsupported: 2,
        skippedSymlinks: 0,
        truncated: false,
      })
      // Call 3: real 5-slice DICOM folder with grantId & truncated flag
      .mockResolvedValueOnce({
        grantId: 'grant-test-001',
        folderPath: PHANTOM_DIR,
        files: dicomPaths,
        skippedUnsupported: 1,
        skippedSymlinks: 0,
        truncated: true,
      });

    const revokeImportGrant = vi.fn().mockResolvedValue(true);

    const bridge: DesktopBridge = {
      mode: 'desktop',
      openDicomFiles: vi.fn().mockResolvedValue([]),
      openDicomFolder: vi.fn().mockResolvedValue(null),
      openDicomFolderFiles,
      revokeImportGrant,
      readDicomFile: vi.fn(async (p: string) => new Uint8Array(fs.readFileSync(p))),
      onMenuOpenFiles: vi.fn(() => unsubFiles),
      onMenuOpenFolder: vi.fn((cb) => {
        folderMenuCb = cb;
        return unsubFolder;
      }),
    };

    const win = window as unknown as { viaraDesktop?: DesktopBridge };
    win.viaraDesktop = bridge;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = renderInto(container, <App />);

    try {
      expect(bridge.onMenuOpenFolder).toHaveBeenCalledTimes(1);
      expect(folderMenuCb).not.toBeNull();

      // 1. User cancellation: no-op, no study loaded
      await act(async () => {
        folderMenuCb!();
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(openDicomFolderFiles).toHaveBeenCalledTimes(1);
      expect(container.textContent).not.toContain('Slice 1 / 5');

      // 2. Empty folder: surfaces informative import error
      await act(async () => {
        folderMenuCb!();
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(openDicomFolderFiles).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain('No valid DICOM files found in selected folder');

      // 3. Valid 5-slice folder: reads DICOM files through bridge and imports into App
      await act(async () => {
        folderMenuCb!();
        for (let i = 0; i < 60; i++) {
          if (container.textContent?.includes('Slice 1 / 5')) break;
          await new Promise((r) => setTimeout(r, 150));
        }
      });
      expect(openDicomFolderFiles).toHaveBeenCalledTimes(3);
      expect(bridge.readDicomFile).toHaveBeenCalledTimes(5);
      expect(container.textContent).toContain('Slice 1 / 5');
      expect(container.textContent).toContain('Folder import truncated');
      expect(revokeImportGrant).toHaveBeenCalledWith('grant-test-001');
    } finally {
      act(() => {
        root.unmount();
      });
      // Every subscription must be paired 1:1 with an unsubscribe (zero leaked listeners)
      expect(unsubFiles).toHaveBeenCalledTimes(
        (bridge.onMenuOpenFiles as ReturnType<typeof vi.fn>).mock.calls.length,
      );
      expect(unsubFolder).toHaveBeenCalledTimes(
        (bridge.onMenuOpenFolder as ReturnType<typeof vi.fn>).mock.calls.length,
      );
      delete win.viaraDesktop;
      container.remove();
      window.history.replaceState({}, '', origSearch || '/');
      restorePolyfill();
    }
  }, 20000);
});
