// @vitest-environment jsdom
/**
 * MprView.lifecycle.test.tsx — Phase 4 (F-012) deterministic MPR async lifecycle tests.
 *
 * Covers all 9 required scenarios against the real MprView React component:
 *  1. Close MPR while setVolumes is pending
 *  2. Switch studies during volume initialization
 *  3. Open and close Oblique/CPR repeatedly
 *  4. Switch between Stack and MPR rapidly
 *  5. Enable and disable 3D during initialization
 *  6. Cancel volume loading
 *  7. Unmount and remount the component
 *  8. Reject a volume-loading promise after cleanup
 *  9. Trigger resizing during destruction
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ParsedDicom } from '../lib/dicom';
import {
  MPR_3D_TOOL_GROUP_ID,
  MPR_3D_VIEWPORT_ID,
  volumeIdForSeries,
} from '../lib/mpr';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T = void>() {
  let resolve!: (val: T | PromiseLike<T>) => void;
  let reject!: (err?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mockState = vi.hoisted(() => {
  return {
    toolGroups: new Map<string, {
      id: string;
      viewports: Set<string>;
      addTool: ReturnType<typeof vi.fn>;
      setToolActive: ReturnType<typeof vi.fn>;
      setToolDisabled: ReturnType<typeof vi.fn>;
      addViewport: ReturnType<typeof vi.fn>;
      removeViewports: ReturnType<typeof vi.fn>;
      getToolInstance: ReturnType<typeof vi.fn>;
    }>(),
    volumeCache: new Map<string, { load: ReturnType<typeof vi.fn> }>(),
    engines: [] as Array<{
      id: string;
      hasBeenDestroyed: boolean;
      viewports: Map<string, Record<string, unknown>>;
      enableElement: ReturnType<typeof vi.fn>;
      disableElement: ReturnType<typeof vi.fn>;
      getViewport: ReturnType<typeof vi.fn>;
      resize: ReturnType<typeof vi.fn>;
      render: ReturnType<typeof vi.fn>;
      destroy: ReturnType<typeof vi.fn>;
    }>,
    eventListeners: new Map<string, Set<EventListener>>(),
    postMountCalls: [] as Array<{ op: string; destroyedEngine: boolean; viewportId: string }>,
    nextSetVolumes: null as (() => Promise<void>) | null,
    nextCreateVolume: null as (() => Promise<{ load: () => Promise<void> }>) | null,
    nextThreeDSetVolumes: null as (() => Promise<void>) | null,
    resizeObserverCallbacks: [] as Array<() => void>,
  };
});

vi.mock('@cornerstonejs/core', () => {
  const cache = {
    getVolume: vi.fn((id: string) => mockState.volumeCache.get(id)),
    removeVolumeLoadObject: vi.fn((id: string) => {
      mockState.volumeCache.delete(id);
    }),
  };
  const eventTarget = {
    addEventListener: vi.fn((name: string, fn: EventListener) => {
      if (!mockState.eventListeners.has(name)) mockState.eventListeners.set(name, new Set());
      mockState.eventListeners.get(name)!.add(fn);
    }),
    removeEventListener: vi.fn((name: string, fn: EventListener) => {
      mockState.eventListeners.get(name)?.delete(fn);
    }),
  };
  const imageLoader = {
    loadImage: vi.fn(async (imageId: string) => ({
      imageId,
      rows: 4,
      columns: 4,
      getPixelData: () => new Float32Array(16).fill(100),
    })),
  };
  const volumeLoader = {
    createAndCacheVolume: vi.fn(async (vid: string) => {
      if (mockState.nextCreateVolume) {
        const vol = await mockState.nextCreateVolume();
        mockState.volumeCache.set(vid, vol as unknown as { load: ReturnType<typeof vi.fn> });
        return vol;
      }
      const vol = { load: vi.fn(() => Promise.resolve()) };
      mockState.volumeCache.set(vid, vol);
      return vol;
    }),
  };
  return {
    cache,
    Enums: {
      OrientationAxis: { AXIAL: 'axial', CORONAL: 'coronal', SAGITTAL: 'sagittal' },
      ViewportType: { ORTHOGRAPHIC: 'orthographic', VOLUME_3D: 'volume3d' },
      Events: { CAMERA_MODIFIED: 'CORNERSTONE_CAMERA_MODIFIED' },
      BlendModes: {
        COMPOSITE: 0,
        MAXIMUM_INTENSITY_BLEND: 1,
        MINIMUM_INTENSITY_BLEND: 2,
        AVERAGE_INTENSITY_BLEND: 3,
      },
    },
    eventTarget,
    getRenderingCapabilities: vi.fn(() => ({ webgl: true })),
    getShouldUseCPURendering: vi.fn(() => false),
    imageLoader,
    volumeLoader,
  };
});

vi.mock('@cornerstonejs/tools', () => {
  const ToolGroupManager = {
    getToolGroup: vi.fn((id: string) => mockState.toolGroups.get(id)),
    createToolGroup: vi.fn((id: string) => {
      const tg = {
        id,
        viewports: new Set<string>(),
        addTool: vi.fn(),
        setToolActive: vi.fn(),
        setToolDisabled: vi.fn(),
        addViewport: vi.fn((vpId: string) => tg.viewports.add(vpId)),
        removeViewports: vi.fn(() => tg.viewports.clear()),
        getToolInstance: vi.fn(() => ({ setToolCenter: vi.fn() })),
      };
      mockState.toolGroups.set(id, tg);
      return tg;
    }),
    destroyToolGroup: vi.fn((id: string) => {
      mockState.toolGroups.delete(id);
    }),
  };
  return {
    annotation: {
      state: {
        getAllAnnotations: vi.fn(() => []),
        removeAnnotation: vi.fn(),
      },
    },
    Enums: {
      Events: { CROSSHAIR_TOOL_CENTER_CHANGED: 'CROSSHAIR_TOOL_CENTER_CHANGED' },
      MouseBindings: { Primary: 1, Secondary: 2, Auxiliary: 4 },
    },
    ToolGroupManager,
    CrosshairsTool: { toolName: 'Crosshairs' },
    PanTool: { toolName: 'Pan' },
    TrackballRotateTool: { toolName: 'TrackballRotate' },
    ZoomTool: { toolName: 'Zoom' },
  };
});

vi.mock('../lib/cornerstone', () => ({
  MPR_RENDERING_ENGINE_ID: 'viaraMprRenderingEngine',
  attachWebglContextLossHandler: vi.fn(() => () => {}),
  ensureCornerstoneInitialized: vi.fn(() => Promise.resolve()),
  createMprRenderingEngine: vi.fn(() => {
    const engine = {
      id: 'viaraMprRenderingEngine',
      hasBeenDestroyed: false,
      viewports: new Map<string, Record<string, unknown>>(),
      enableElement: vi.fn((entry: { viewportId: string; type: string }) => {
        const vp = {
          id: entry.viewportId,
          setVolumes: vi.fn(async () => {
            if (entry.type === 'volume3d' && mockState.nextThreeDSetVolumes) {
              return mockState.nextThreeDSetVolumes();
            }
            if (entry.type !== 'volume3d' && mockState.nextSetVolumes) {
              return mockState.nextSetVolumes();
            }
          }),
          setOrientation: vi.fn(() => {
            mockState.postMountCalls.push({
              op: 'setOrientation',
              destroyedEngine: engine.hasBeenDestroyed,
              viewportId: entry.viewportId,
            });
          }),
          setProperties: vi.fn(() => {
            mockState.postMountCalls.push({
              op: 'setProperties',
              destroyedEngine: engine.hasBeenDestroyed,
              viewportId: entry.viewportId,
            });
          }),
          resetCamera: vi.fn(() => {
            mockState.postMountCalls.push({
              op: 'resetCamera',
              destroyedEngine: engine.hasBeenDestroyed,
              viewportId: entry.viewportId,
            });
          }),
          resetCameraForResize: vi.fn(),
          render: vi.fn(() => {
            mockState.postMountCalls.push({
              op: 'render',
              destroyedEngine: engine.hasBeenDestroyed,
              viewportId: entry.viewportId,
            });
          }),
          getCamera: vi.fn(() => ({ focalPoint: [0, 0, 2] })),
          setCamera: vi.fn(),
          getSliceIndex: vi.fn(() => 0),
          setBlendMode: vi.fn(),
          resetSlabThickness: vi.fn(),
          setSlabThickness: vi.fn(),
          removeAllActors: vi.fn(),
        };
        engine.viewports.set(entry.viewportId, vp);
      }),
      disableElement: vi.fn((id: string) => {
        engine.viewports.delete(id);
      }),
      getViewport: vi.fn((id: string) => engine.viewports.get(id)),
      resize: vi.fn(),
      render: vi.fn(),
      destroy: vi.fn(() => {
        engine.hasBeenDestroyed = true;
      }),
    };
    mockState.engines.push(engine);
    return engine;
  }),
  destroyMprRenderingEngine: vi.fn((engine: { destroy?: () => void } | null) => {
    engine?.destroy?.();
  }),
}));

import MprView from './MprView';

function makeSeries(studyUID: string, seriesUID: string, prefix: string): ParsedDicom[] {
  return [0, 1, 2, 3].map((k) => ({
    file: new File([new Uint8Array(8)], `${prefix}-${k}.dcm`),
    imageId: `${prefix}-${k}`,
    patientID: `P-${studyUID}`,
    studyInstanceUID: studyUID,
    seriesInstanceUID: seriesUID,
    sopInstanceUID: `${seriesUID}.${k}`,
    rows: 4,
    columns: 4,
    bitsStored: 16,
    pixelRepresentation: 1,
    samplesPerPixel: 1,
    photometricInterpretation: 'MONOCHROME2',
    pixelSpacing: [1, 1],
    imagePositionPatient: [0, 0, k * 2],
    imageOrientationPatient: [[1, 0, 0], [0, 1, 0]],
    sliceThickness: 2,
    windowCenter: 40,
    windowWidth: 400,
    geometry: {
      rows: 4,
      columns: 4,
      pixelSpacing: [1, 1],
      imagePositionPatient: [0, 0, k * 2],
      imageOrientationPatient: [[1, 0, 0], [0, 1, 0]],
    },
    parseWarnings: [],
  }));
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('MprView async lifecycle determinism (Phase 4 / F-012)', () => {
  let origResizeObserver: typeof ResizeObserver | undefined;
  const containers: HTMLElement[] = [];

  beforeEach(() => {
    mockState.toolGroups.clear();
    mockState.volumeCache.clear();
    mockState.engines.length = 0;
    mockState.eventListeners.clear();
    mockState.postMountCalls.length = 0;
    mockState.nextSetVolumes = null;
    mockState.nextCreateVolume = null;
    mockState.nextThreeDSetVolumes = null;
    mockState.resizeObserverCallbacks.length = 0;
    origResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        mockState.resizeObserverCallbacks.push(() => cb([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = origResizeObserver as typeof ResizeObserver;
    for (const c of containers.splice(0)) c.remove();
  });

  function mountMpr(props?: Partial<React.ComponentProps<typeof MprView>>) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);
    const defaultProps: React.ComponentProps<typeof MprView> = {
      images: makeSeries('1.2.1', '1.2.1.1', 's1'),
      seriesLabel: 'CT Series 1',
      studyUID: '1.2.1',
      seriesUID: '1.2.1.1',
      initialVoi: { windowWidth: 400, windowCenter: 40 },
      ready: true,
      onRefused: vi.fn(),
      onExit: vi.fn(),
      ...props,
    };
    act(() => {
      root.render(<MprView {...defaultProps} />);
    });
    return { container, root, defaultProps };
  }

  it('1. close MPR while setVolumes is pending does not touch destroyed engine or recreate tool groups', async () => {
    const d = deferred<void>();
    mockState.nextSetVolumes = () => d.promise;

    const { root } = mountMpr();
    await flushMicrotasks();
    expect(mockState.engines).toHaveLength(1);
    const engine = mockState.engines[0]!;

    // Unmount while setVolumes is pending
    act(() => {
      root.unmount();
    });
    expect(engine.hasBeenDestroyed).toBe(true);
    expect(mockState.toolGroups.size).toBe(0);
    expect(mockState.volumeCache.size).toBe(0);

    // Now pending setVolumes resolves late
    mockState.postMountCalls.length = 0;
    d.resolve();
    await flushMicrotasks();

    expect(mockState.postMountCalls).toEqual([]);
    expect(mockState.toolGroups.size).toBe(0);
    expect(mockState.volumeCache.size).toBe(0);
  });

  it('2. switch studies during volume initialization aborts stale study without contaminating new study', async () => {
    const firstSetVol = deferred<void>();
    let call = 0;
    mockState.nextSetVolumes = () => {
      call += 1;
      if (call === 1) return firstSetVol.promise;
      return Promise.resolve();
    };

    const { container, root, defaultProps } = mountMpr();
    await flushMicrotasks();
    const firstEngine = mockState.engines[0]!;

    // Switch to study 2 while study 1 setVolumes is pending
    act(() => {
      root.render(
        <MprView
          {...defaultProps}
          images={makeSeries('1.2.2', '1.2.2.1', 's2')}
          studyUID="1.2.2"
          seriesUID="1.2.2.1"
        />,
      );
    });
    await flushMicrotasks();

    expect(firstEngine.hasBeenDestroyed).toBe(true);
    expect(mockState.engines.length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('[data-mpr-phase]')?.getAttribute('data-mpr-phase')).toBe('ready');

    // Late resolution of study 1 must not touch study 1 destroyed engine or break study 2
    mockState.postMountCalls.length = 0;
    firstSetVol.resolve();
    await flushMicrotasks();
    expect(mockState.postMountCalls.filter((c) => c.destroyedEngine)).toEqual([]);
    expect(mockState.volumeCache.has(volumeIdForSeries('1.2.1', '1.2.1.1'))).toBe(false);
    expect(mockState.volumeCache.has(volumeIdForSeries('1.2.2', '1.2.2.1'))).toBe(true);

    act(() => {
      root.unmount();
    });
  });

  it('3. open and close Oblique/CPR repeatedly keeps MPR healthy without errors or leaked tool groups', async () => {
    const { container, root } = mountMpr();
    await flushMicrotasks();
    expect(container.querySelector('[data-mpr-phase]')?.getAttribute('data-mpr-phase')).toBe('ready');

    for (let i = 0; i < 6; i++) {
      const btn = Array.from(container.querySelectorAll('button')).find((b) =>
        /Oblique|Hide Oblique/i.test(b.textContent ?? ''),
      ) as HTMLButtonElement;
      expect(btn).toBeDefined();
      act(() => {
        btn.click();
      });
      await flushMicrotasks(2);
    }

    expect(container.querySelector('[data-mpr-phase]')?.getAttribute('data-mpr-phase')).toBe('ready');
    expect(mockState.toolGroups.size).toBe(1);
    act(() => {
      root.unmount();
    });
  });

  it('4. rapid Stack <-> MPR mount/unmount cycles leave zero orphaned engines, tool groups, or volumes', async () => {
    for (let i = 0; i < 8; i++) {
      const { root } = mountMpr();
      await flushMicrotasks(2);
      act(() => {
        root.unmount();
      });
    }
    await flushMicrotasks();
    expect(mockState.engines.every((e) => e.hasBeenDestroyed)).toBe(true);
    expect(mockState.toolGroups.size).toBe(0);
    expect(mockState.volumeCache.size).toBe(0);
  });

  it('5. enable and disable 3D while 3D setVolumes is pending aborts cleanly without stale updates', async () => {
    const threeD = deferred<void>();
    mockState.nextThreeDSetVolumes = () => threeD.promise;

    const { container, root } = mountMpr();
    await flushMicrotasks();

    const showBtn = () =>
      Array.from(container.querySelectorAll('button')).find((b) =>
        /3D/i.test(b.textContent ?? ''),
      ) as HTMLButtonElement;

    act(() => {
      showBtn().click();
    });
    await flushMicrotasks();
    expect(mockState.toolGroups.has(MPR_3D_TOOL_GROUP_ID)).toBe(true);

    // Disable 3D immediately before setVolumes resolves
    act(() => {
      showBtn().click();
    });
    await flushMicrotasks();
    expect(mockState.toolGroups.has(MPR_3D_TOOL_GROUP_ID)).toBe(false);

    mockState.postMountCalls.length = 0;
    threeD.resolve();
    await flushMicrotasks();
    expect(mockState.postMountCalls.filter((c) => c.viewportId === MPR_3D_VIEWPORT_ID)).toEqual([]);

    act(() => {
      root.unmount();
    });
  });

  it('6. cancel volume loading mid-create removes volume load object and avoids unhandled rejection', async () => {
    const createVol = deferred<{ load: () => Promise<void> }>();
    mockState.nextCreateVolume = () => createVol.promise;

    const { root } = mountMpr();
    await flushMicrotasks();

    act(() => {
      root.unmount();
    });

    createVol.resolve({ load: vi.fn(() => Promise.resolve()) });
    await flushMicrotasks();
    expect(mockState.volumeCache.size).toBe(0);
    expect(mockState.engines).toHaveLength(0);
  });

  it('7. unmount and remount recovers cleanly on a fresh engine and volume generation', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    containers.push(container);
    const props: React.ComponentProps<typeof MprView> = {
      images: makeSeries('1.2.7', '1.2.7.1', 's7'),
      seriesLabel: 'CT Series 7',
      studyUID: '1.2.7',
      seriesUID: '1.2.7.1',
      initialVoi: { windowWidth: 400, windowCenter: 40 },
      ready: true,
      onRefused: vi.fn(),
      onExit: vi.fn(),
    };

    const r1 = createRoot(container);
    act(() => {
      r1.render(<MprView {...props} />);
    });
    await flushMicrotasks();
    expect(mockState.engines).toHaveLength(1);
    act(() => {
      r1.unmount();
    });
    expect(mockState.engines[0]!.hasBeenDestroyed).toBe(true);

    const r2 = createRoot(container);
    act(() => {
      r2.render(<MprView {...props} />);
    });
    await flushMicrotasks();
    expect(mockState.engines).toHaveLength(2);
    expect(mockState.engines[1]!.hasBeenDestroyed).toBe(false);
    expect(container.querySelector('[data-mpr-phase]')?.getAttribute('data-mpr-phase')).toBe('ready');

    act(() => {
      r2.unmount();
    });
  });

  it('8. rejecting a volume-loading promise after cleanup causes zero uncaught errors and leaves engine cleaned', async () => {
    const volLoad = deferred<void>();
    mockState.nextCreateVolume = async () => ({ load: () => volLoad.promise });

    const { root } = mountMpr();
    await flushMicrotasks();
    act(() => {
      root.unmount();
    });

    volLoad.reject(new Error('late network/volume load failure'));
    await flushMicrotasks();

    expect(mockState.volumeCache.size).toBe(0);
    expect(mockState.toolGroups.size).toBe(0);
  });

  it('9. triggering resize during and after destruction is a safe no-op', async () => {
    const { root } = mountMpr();
    await flushMicrotasks();
    const engine = mockState.engines[0]!;
    engine.resize.mockClear();

    act(() => {
      root.unmount();
      window.dispatchEvent(new Event('resize'));
      document.dispatchEvent(new Event('fullscreenchange'));
      for (const cb of mockState.resizeObserverCallbacks) cb();
    });
    await new Promise((r) => setTimeout(r, 150));

    expect(engine.hasBeenDestroyed).toBe(true);
    expect(engine.resize).not.toHaveBeenCalled();
  });
});
