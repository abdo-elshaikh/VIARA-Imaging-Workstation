import { describe, expect, it, vi } from 'vitest';
import {
  createParentBridge,
  parseParentOriginFromFragment,
} from './parentBridge';

describe('parentBridge — VIARA RIS/PACS postMessage integration contract', () => {
  it('parses valid http/https parentOrigin and rejects wildcard/javascript/null origins', () => {
    expect(
      parseParentOriginFromFragment('#viaraToken=abc&parentOrigin=https%3A%2F%2Fris.viara.local%3A5173'),
    ).toBe('https://ris.viara.local:5173');
    expect(parseParentOriginFromFragment('#parentOrigin=http://127.0.0.1:5173')).toBe(
      'http://127.0.0.1:5173',
    );
    expect(parseParentOriginFromFragment('#parentOrigin=*')).toBeNull();
    expect(parseParentOriginFromFragment('#parentOrigin=javascript:alert(1)')).toBeNull();
    expect(parseParentOriginFromFragment('#parentOrigin=null')).toBeNull();
    expect(parseParentOriginFromFragment('#viaraToken=abc')).toBeNull();
  });

  it('rejects messages from untrusted origins or wrong source windows, and accepts verified parent messages', () => {
    const listeners: Array<(e: MessageEvent) => void> = [];
    const fakeWin = {
      addEventListener: (_: string, fn: EventListener) => listeners.push(fn as (e: MessageEvent) => void),
      removeEventListener: (_: string, fn: EventListener) => {
        const idx = listeners.indexOf(fn as (e: MessageEvent) => void);
        if (idx >= 0) listeners.splice(idx, 1);
      },
    };
    const posted: Array<{ msg: unknown; origin: string }> = [];
    const parentWin = {
      postMessage: (msg: unknown, origin: string) => posted.push({ msg, origin }),
    };

    const onTokenUpdate = vi.fn();
    const onStudyContext = vi.fn();
    const onNavigateToImage = vi.fn().mockReturnValue(true);
    const onStatusRequest = vi.fn();

    const bridge = createParentBridge(
      'https://ris.viara.local',
      { onTokenUpdate, onStudyContext, onNavigateToImage, onStatusRequest },
      { win: fakeWin, targetWindow: parentWin },
    );
    expect(bridge).not.toBeNull();

    // 1. Wrong origin -> ignored
    listeners[0]!({
      origin: 'https://evil.example',
      source: parentWin,
      data: { type: 'viara:viewer-token', token: 'stolen' },
    } as unknown as MessageEvent);
    expect(onTokenUpdate).not.toHaveBeenCalled();

    // 2. Wrong source window -> ignored
    listeners[0]!({
      origin: 'https://ris.viara.local',
      source: {},
      data: { type: 'viara:viewer-token', token: 'spoofed' },
    } as unknown as MessageEvent);
    expect(onTokenUpdate).not.toHaveBeenCalled();

    // 3. Trusted token renewal
    listeners[0]!({
      origin: 'https://ris.viara.local',
      source: parentWin,
      data: { type: 'viara:viewer-token', token: 'renewed.jwt.token' },
    } as unknown as MessageEvent);
    expect(onTokenUpdate).toHaveBeenCalledWith('renewed.jwt.token');

    // 4. Trusted study context
    listeners[0]!({
      origin: 'https://ris.viara.local',
      source: parentWin,
      data: {
        type: 'viara:study-context',
        context: {
          patientName: 'Test^Patient',
          patientId: 'MRN-1001',
          accession: 'ACC-2026-0001',
          modality: 'CT',
          studyDescription: 'CT Chest',
          examStatus: 'Reporting',
          criticalResult: true,
        },
      },
    } as unknown as MessageEvent);
    expect(onStudyContext).toHaveBeenCalledWith(
      expect.objectContaining({
        accession: 'ACC-2026-0001',
        patientId: 'MRN-1001',
        criticalResult: true,
      }),
    );

    // 5. Key image navigation sends back exact requestId result to parentOrigin
    listeners[0]!({
      origin: 'https://ris.viara.local',
      source: parentWin,
      data: {
        type: 'viara:navigate-to-image',
        studyInstanceUid: '1.2.3',
        seriesInstanceUid: '1.2.3.4',
        sopInstanceUid: '1.2.3.4.5',
        frameNumber: 1,
        requestId: 'req-42',
      },
    } as unknown as MessageEvent);
    expect(onNavigateToImage).toHaveBeenCalledTimes(1);
    expect(posted).toContainEqual({
      msg: { type: 'viara:key-image-navigation-result', requestId: 'req-42', success: true },
      origin: 'https://ris.viara.local',
    });

    // 6. Outbound measurement insert & viewer status target exact parentOrigin
    bridge!.sendInsertMeasurement({
      studyInstanceUid: '1.2.3',
      measurementId: 'm-1',
      label: 'Nodule diameter',
      summary: '14.2 mm',
      unit: 'mm',
    });
    expect(posted[posted.length - 1]).toEqual({
      msg: {
        type: 'viara:insert-measurement',
        studyInstanceUid: '1.2.3',
        measurementId: 'm-1',
        label: 'Nodule diameter',
        summary: '14.2 mm',
        unit: 'mm',
      },
      origin: 'https://ris.viara.local',
    });

    bridge!.dispose();
    expect(listeners.length).toBe(0);
  });
});
