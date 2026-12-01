import { describe, expect, it, vi } from 'vitest';
import {
  desktopFileName,
  desktopFilesToFiles,
  getDesktopBridge,
  type DesktopBridge,
} from './desktopBridge';

function fakeBridge(): DesktopBridge & { readCalls: string[] } {
  const readCalls: string[] = [];
  return {
    readCalls,
    mode: 'desktop',
    openDicomFiles: vi.fn().mockResolvedValue([]),
    openDicomFolder: vi.fn().mockResolvedValue(null),
    readDicomFile: vi.fn(async (p: string) => {
      readCalls.push(p);
      return new Uint8Array([0x44, 0x49, 0x43, 0x4d]);
    }),
    onMenuOpenFiles: vi.fn(() => () => {}),
    onMenuOpenFolder: vi.fn(() => () => {}),
  };
}

describe('getDesktopBridge', () => {
  it('returns null when the bridge is absent (web viewer)', () => {
    expect(getDesktopBridge({})).toBeNull();
    expect(getDesktopBridge()).toBeNull();
  });

  it('returns the bridge when present', () => {
    const bridge = fakeBridge();
    expect(getDesktopBridge({ viaraDesktop: bridge })).toBe(bridge);
  });
});

describe('desktopFileName', () => {
  it('takes the basename for both separators', () => {
    expect(desktopFileName('C:\\Users\\rad\\IM-0001.dcm')).toBe('IM-0001.dcm');
    expect(desktopFileName('/home/rad/study/IM-0002.dcm')).toBe('IM-0002.dcm');
    expect(desktopFileName('IM-0003.dcm')).toBe('IM-0003.dcm');
  });
});

describe('desktopFilesToFiles', () => {
  it('reads each selected path into a File, in order', async () => {
    const bridge = fakeBridge();
    const files = await desktopFilesToFiles(bridge, [
      'C:\\data\\IM-0001.dcm',
      'C:\\data\\IM-0002.dcm',
    ]);
    expect(files).toHaveLength(2);
    expect(files[0]!.name).toBe('IM-0001.dcm');
    expect(files[1]!.name).toBe('IM-0002.dcm');
    expect(bridge.readCalls).toEqual(['C:\\data\\IM-0001.dcm', 'C:\\data\\IM-0002.dcm']);
    expect(new Uint8Array(await files[0]!.arrayBuffer())).toEqual(
      new Uint8Array([0x44, 0x49, 0x43, 0x4d]),
    );
  });

  it('rejects when a read fails (caller must report it, not drop it)', async () => {
    const bridge = fakeBridge();
    bridge.readDicomFile = vi
      .fn()
      .mockRejectedValue(new Error('file too large')) as unknown as DesktopBridge['readDicomFile'];
    await expect(desktopFilesToFiles(bridge, ['C:\\data\\big.dcm'])).rejects.toThrow(
      'file too large',
    );
  });
});
