// @vitest-environment jsdom
/**
 * Viewport.readiness.test.tsx — Phase 1 (F-002) actual Viewport component integration tests.
 *
 * Mounts the real Viewport React component with deterministic Cornerstone event
 * emission to verify setStack / setImageIdIndex / IMAGE_LOAD_ERROR /
 * IMAGE_CACHE_IMAGE_ADDED / IMAGE_RENDERED / STACK_NEW_IMAGE / PRE_STACK_NEW_IMAGE
 * ordering semantics against element.dataset.readiness* and visible error banners.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ParsedDicom } from '../lib/dicom';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T = string>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const vpMock = vi.hoisted(() => ({
  cacheImages: new Map<string, Record<string, unknown>>(),
  cacheLoadedIds: new Set<string>(),
  targetListeners: new Map<string, Set<EventListener>>(),
  elementListeners: new Map<string, Set<EventListener>>(),
  currentImageId: '' as string | null,
  currentImageIdIndex: 0,
  currentCornerstoneImage: null as Record<string, unknown> | null,
  imageIds: [] as string[],
  nextSetStack: null as ((ids: string[], start: number) => Promise<string>) | null,
  nextSetImageIdIndex: null as ((idx: number) => Promise<string>) | null,
}));

vi.mock('@cornerstonejs/core', () => {
  const cache = {
    getImage: vi.fn((id: string) => vpMock.cacheImages.get(id)),
    isLoaded: vi.fn((id: string) => vpMock.cacheLoadedIds.has(id)),
    getCacheSize: vi.fn(() => 0),
    getMaxCacheSize: vi.fn(() => 512 * 1024 * 1024),
  };
  const eventTarget = {
    addEventListener: vi.fn((type: string, fn: EventListener) => {
      if (!vpMock.targetListeners.has(type)) vpMock.targetListeners.set(type, new Set());
      vpMock.targetListeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: EventListener) => {
      vpMock.targetListeners.get(type)?.delete(fn);
    }),
  };
  return {
    cache,
    Enums: {
      ViewportType: { STACK: 'stack' },
      Events: {
        IMAGE_RENDERED: 'CORNERSTONE_IMAGE_RENDERED',
        PRE_STACK_NEW_IMAGE: 'CORNERSTONE_PRE_STACK_NEW_IMAGE',
        STACK_NEW_IMAGE: 'CORNERSTONE_STACK_NEW_IMAGE',
        CAMERA_MODIFIED: 'CORNERSTONE_CAMERA_MODIFIED',
        VOI_MODIFIED: 'CORNERSTONE_VOI_MODIFIED',
        IMAGE_LOAD_ERROR: 'CORNERSTONE_IMAGE_LOAD_ERROR',
        IMAGE_CACHE_IMAGE_ADDED: 'CORNERSTONE_IMAGE_CACHE_IMAGE_ADDED',
      },
    },
    eventTarget,
  };
});

vi.mock('@cornerstonejs/tools', () => {
  const toolGroups = new Map<string, {
    addTool: ReturnType<typeof vi.fn>;
    setToolActive: ReturnType<typeof vi.fn>;
    setToolDisabled: ReturnType<typeof vi.fn>;
    setToolPassive: ReturnType<typeof vi.fn>;
    addViewport: ReturnType<typeof vi.fn>;
    removeViewports: ReturnType<typeof vi.fn>;
  }>();
  return {
    Enums: { MouseBindings: { Primary: 1, Secondary: 2, Auxiliary: 4, Wheel: 8 } },
    ToolGroupManager: {
      getToolGroup: vi.fn((id: string) => toolGroups.get(id)),
      createToolGroup: vi.fn((id: string) => {
        const tg = {
          addTool: vi.fn(),
          setToolActive: vi.fn(),
          setToolDisabled: vi.fn(),
          setToolPassive: vi.fn(),
          addViewport: vi.fn(),
          removeViewports: vi.fn(),
        };
        toolGroups.set(id, tg);
        return tg;
      }),
    },
    StackScrollTool: { toolName: 'StackScroll' },
    ZoomTool: { toolName: 'Zoom' },
    PanTool: { toolName: 'Pan' },
    WindowLevelTool: { toolName: 'WindowLevel' },
  };
});

vi.mock('../lib/cornerstone', () => {
  const viewport = {
    getCurrentImageId: vi.fn(() => vpMock.currentImageId ?? undefined),
    getCurrentImageIdIndex: vi.fn(() => vpMock.currentImageIdIndex),
    getCornerstoneImage: vi.fn(() => vpMock.currentCornerstoneImage),
    getImageIds: vi.fn(() => vpMock.imageIds),
    setStack: vi.fn((ids: string[], start: number) => {
      vpMock.imageIds = [...ids];
      if (vpMock.nextSetStack) return vpMock.nextSetStack(ids, start);
      return Promise.resolve(ids[start] ?? '');
    }),
    setImageIdIndex: vi.fn((idx: number) => {
      if (vpMock.nextSetImageIdIndex) return vpMock.nextSetImageIdIndex(idx);
      return Promise.resolve(vpMock.imageIds[idx] ?? '');
    }),
    setProperties: vi.fn(),
    render: vi.fn(),
    resetCameraForResize: vi.fn(),
    getCamera: vi.fn(() => ({ flipHorizontal: false, flipVertical: false })),
    getRotation: vi.fn(() => 0),
    setViewPresentation: vi.fn(),
    removeAllActors: vi.fn(),
    canvasToWorld: vi.fn(() => [0, 0, 0]),
    worldToCanvas: vi.fn(() => [0, 0]),
  };
  const sharedEngine = {
    enableElement: vi.fn((entry: { element: HTMLElement }) => {
      const origAdd = entry.element.addEventListener.bind(entry.element);
      vi.spyOn(entry.element, 'addEventListener').mockImplementation((t, fn, opts) => {
        if (!vpMock.elementListeners.has(t)) vpMock.elementListeners.set(t, new Set());
        vpMock.elementListeners.get(t)!.add(fn as EventListener);
        origAdd(t, fn as EventListener, opts);
      });
    }),
    disableElement: vi.fn(),
    getViewport: vi.fn(() => viewport),
    resize: vi.fn(),
  };
  return {
    RENDERING_ENGINE_ID: 'viaraRenderingEngine',
    attachWebglContextLossHandler: vi.fn(() => () => {}),
    ensureCornerstoneInitialized: vi.fn(() => Promise.resolve()),
    getSharedRenderingEngine: vi.fn(() => sharedEngine),
  };
});

import Viewport from './Viewport';

function makeImg(imageId: string, rows = 4, columns = 4): ParsedDicom {
  return {
    file: new File([new Uint8Array(8)], `${imageId}.dcm`),
    imageId,
    patientID: 'P-1',
    studyInstanceUID: '1.2.3.1',
    seriesInstanceUID: '1.2.3.1.1',
    sopInstanceUID: `1.2.3.1.1.${imageId}`,
    rows,
    columns,
    bitsStored: 16,
    pixelRepresentation: 1,
    samplesPerPixel: 1,
    photometricInterpretation: 'MONOCHROME2',
    pixelSpacing: [1, 1],
    imagePositionPatient: [0, 0, 0],
    imageOrientationPatient: [[1, 0, 0], [0, 1, 0]],
    windowCenter: 40,
    windowWidth: 400,
    geometry: {
      rows,
      columns,
      pixelSpacing: [1, 1],
      imagePositionPatient: [0, 0, 0],
      imageOrientationPatient: [[1, 0, 0], [0, 1, 0]],
    },
    parseWarnings: [],
  };
}

function dispatchTarget(type: string, detail: unknown) {
  const ev = new CustomEvent(type, { detail });
  for (const fn of vpMock.targetListeners.get(type) ?? []) {
    fn(ev);
  }
}

function dispatchElement(el: HTMLElement, type: string, detail: unknown) {
  act(() => {
    el.dispatchEvent(new CustomEvent(type, { detail }));
  });
}

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('Viewport component stack readiness integration (F-002)', () => {
  const containers: HTMLElement[] = [];

  beforeEach(() => {
    vpMock.cacheImages.clear();
    vpMock.cacheLoadedIds.clear();
    vpMock.targetListeners.clear();
    vpMock.elementListeners.clear();
    vpMock.currentImageId = null;
    vpMock.currentImageIdIndex = 0;
    vpMock.currentCornerstoneImage = null;
    vpMock.imageIds = [];
    vpMock.nextSetStack = null;
    vpMock.nextSetImageIdIndex = null;
  });

  afterEach(() => {
    for (const c of containers.splice(0)) c.remove();
  });

  function mountViewport(images: ParsedDicom[], frameIndex = 0) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);
    const props: React.ComponentProps<typeof Viewport> = {
      viewportId: 'viara-viewport-0',
      toolGroupId: 'viara-tool-group-0',
      slotLabel: 'Viewport 1',
      images,
      voi: { windowWidth: 400, windowCenter: 40 },
      invert: false,
      activeTool: 'windowlevel',
      cinePlaying: false,
      cineFps: 10,
      frameIndex,
      onFrameChange: vi.fn(),
      measurements: [],
      onAddMeasurement: vi.fn(),
      active: true,
      onActivate: vi.fn(),
      ready: true,
      onDropSeries: vi.fn(),
    };
    act(() => {
      root.render(<Viewport {...props} />);
    });
    return { container, root, props };
  }

  it('requires cache + pixel validation + IMAGE_RENDERED before promoting element dataset to READY_VALID', async () => {
    const d = deferred<string>();
    const csImg = { rows: 4, columns: 4, numberOfComponents: 1, getPixelData: () => new Int16Array(16) };
    vpMock.nextSetStack = () => d.promise;

    const { container, root } = mountViewport([makeImg('dicomfile:0')]);
    await flush();
    const el = container.querySelector('.viewport-element') as HTMLElement;

    // Resolve setStack BEFORE cache insertion
    vpMock.currentImageId = 'dicomfile:0';
    vpMock.currentImageIdIndex = 0;
    vpMock.currentCornerstoneImage = csImg;
    act(() => {
      d.resolve('dicomfile:0');
    });
    await flush();
    expect(el.dataset.readinessState).toBe('PENDING');

    // Insert cache without render -> STILL PENDING
    vpMock.cacheImages.set('dicomfile:0', csImg);
    vpMock.cacheLoadedIds.add('dicomfile:0');
    act(() => {
      dispatchTarget('CORNERSTONE_IMAGE_CACHE_IMAGE_ADDED', {
        image: { imageId: 'dicomfile:0', image: csImg },
      });
    });
    expect(el.dataset.readinessState).toBe('PENDING');

    // Now IMAGE_RENDERED -> promotes to READY_VALID cleanly
    dispatchElement(el, 'CORNERSTONE_IMAGE_RENDERED', { viewportId: 'viara-viewport-0' });
    expect(el.dataset.readinessState).toBe('READY_VALID');
    expect(el.dataset.readinessImageIdentityMatch).toBe('true');
    expect(el.dataset.readinessPixelValidated).toBe('true');
    expect(el.dataset.readinessExpectedImageId).toBe('dicomfile:0');
    expect(el.dataset.readinessActualImageId).toBe('dicomfile:0');

    act(() => root.unmount());
  });

  it('keeps genuine IMAGE_LOAD_ERROR visible even while prior frame continues re-rendering', async () => {
    const img0 = { rows: 4, columns: 4, numberOfComponents: 1, getPixelData: () => new Int16Array(16) };
    vpMock.currentImageId = 'dicomfile:0';
    vpMock.currentImageIdIndex = 0;
    vpMock.currentCornerstoneImage = img0;
    vpMock.cacheImages.set('dicomfile:0', img0);
    vpMock.cacheLoadedIds.add('dicomfile:0');

    const { container, root, props } = mountViewport([makeImg('dicomfile:0'), makeImg('dicomfile:1')], 0);
    await flush();
    const el = container.querySelector('.viewport-element') as HTMLElement;
    dispatchElement(el, 'CORNERSTONE_IMAGE_RENDERED', { viewportId: 'viara-viewport-0' });
    expect(el.dataset.readinessState).toBe('READY_VALID');

    // Navigate to frame 1 which fails to load while frame 0 stays on screen
    const d1 = deferred<string>();
    vpMock.nextSetImageIdIndex = () => d1.promise;
    act(() => {
      root.render(<Viewport {...props} frameIndex={1} />);
    });
    await flush();

    act(() => {
      dispatchTarget('CORNERSTONE_IMAGE_LOAD_ERROR', { imageId: 'dicomfile:1' });
    });
    expect(el.dataset.readinessState).toBe('FAILED');
    expect(container.textContent).toContain('Could not load this image: it failed to decode');

    // Prior frame 0 renders again — MUST NOT clear FAILED state on frame 1!
    dispatchElement(el, 'CORNERSTONE_IMAGE_RENDERED', { viewportId: 'viara-viewport-0' });
    expect(el.dataset.readinessState).toBe('FAILED');
    expect(container.textContent).toContain('Could not load this image: it failed to decode');

    d1.reject(new Error('decode failed'));
    await flush();
    expect(el.dataset.readinessState).toBe('FAILED');

    act(() => root.unmount());
  });

  it('flags invalid decoded pixel count as FAILED when cache is matched and loaded', async () => {
    const badImg = { rows: 4, columns: 4, numberOfComponents: 1, getPixelData: () => new Int16Array(4) }; // expected 16!
    vpMock.currentImageId = 'dicomfile:bad';
    vpMock.currentImageIdIndex = 0;
    vpMock.currentCornerstoneImage = badImg;
    vpMock.cacheImages.set('dicomfile:bad', badImg);
    vpMock.cacheLoadedIds.add('dicomfile:bad');

    const { container, root } = mountViewport([makeImg('dicomfile:bad', 4, 4)]);
    await flush();
    const el = container.querySelector('.viewport-element') as HTMLElement;
    expect(el.dataset.readinessState).toBe('FAILED');
    expect(el.dataset.readinessPixelValidated).toBe('false');
    expect(container.textContent).toContain('pixel');

    act(() => root.unmount());
  });
});
