/**
 * cornerstone.ts — one-time Cornerstone3D initialisation.
 *
 * - core init (rendering engine, GPU/CPU fallback handled by Cornerstone)
 * - dicom-image-loader init (wadouri file loader, decode web workers)
 * - tools init + registration of the four MVP tools
 *
 * No credentials, no server URLs and no patient data live here.
 */

import { cache as csCache, init as csInit, RenderingEngine } from '@cornerstonejs/core';
import {
  init as csToolsInit,
  addTool,
  CrosshairsTool,
  StackScrollTool,
  TrackballRotateTool,
  ZoomTool,
  PanTool,
  WindowLevelTool,
} from '@cornerstonejs/tools';
import { init as dicomImageLoaderInit } from '@cornerstonejs/dicom-image-loader';
import { debugHandlesEnabled } from './entryTiming';
import { installModalityLutDisplayHook } from './modalityLutDisplay';

export const RENDERING_ENGINE_ID = 'viaraRenderingEngine';
export const VIEWPORT_ID = 'viaraStackViewport';
export const TOOL_GROUP_ID = 'viaraToolGroup';

/**
 * Multi-viewport (Milestone B): each layout slot gets its own
 * viewportId + tool group id, derived from the slot index so the ids
 * are stable across layout switches. Legacy single-viewport ids above
 * are kept for backwards compatibility.
 */
export function viewportIdForSlot(slot: number): string {
  return `viara-viewport-${slot}`;
}

export function toolGroupIdForSlot(slot: number): string {
  return `viara-tool-group-${slot}`;
}

let initPromise: Promise<void> | null = null;

/** Idempotent: safe to call from several components. */
export function ensureCornerstoneInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      // NEW-W3B-01 root fix: Cornerstone3D's ContextPoolRenderingEngine defaults
      // to webGlContextCount=7 per RenderingEngine instance. With 2 persistent
      // engines (Stack + MPR) plus 3 capability-probe contexts, 7+7+3=17 exceeds
      // Chromium's 16-context pool and evicts 3 contexts. Setting the official
      // Cornerstone3D config webGlContextCount=4 bounds total contexts to
      // 4+4+3=11 (supporting up to 2x2 Stack + full MPR/3D with zero evictions).
      csInit({
        debug: {
          statsOverlay: false,
          fidelityIndicatorDebug: false,
        },
        rendering: {
          webGlContextCount: 4,
        },
      });
      csToolsInit();
      dicomImageLoaderInit({
        maxWebWorkers: Math.max(
          1,
          Math.min(2, (navigator.hardwareConcurrency || 1) - 0),
        ),
      });
      addTool(StackScrollTool);
      addTool(ZoomTool);
      addTool(PanTool);
      addTool(WindowLevelTool);
      // Milestone D: CrosshairsTool (shared MPR tool group) and
      // TrackballRotateTool (3D viewport). Registered once, here, so
      // MprView never re-registers them.
      addTool(CrosshairsTool);
      addTool(TrackballRotateTool);
      // RB-B-03: the Modality-LUT display hook must be installed before
      // any image loads, so the first render already carries the LUT.
      installModalityLutDisplayHook();
    })();
  }
  return initPromise;
}

/**
 * One shared RenderingEngine for all viewport slots. Creating one
 * engine per Viewport component with the same id would collide, so
 * slots share the engine and differ only by viewportId / tool group.
 * The engine lives for the page session and is never destroyed by a
 * single viewport unmount (unmount only disables its element).
 */
let sharedEngine: RenderingEngine | null = null;

/**
 * A5-08 — WebGL context-loss handling.
 *
 * A GPU-process crash / driver reset fires `webglcontextlost` on the
 * rendering canvas; without a handler the viewport goes black with
 * no message and no recovery. The listener is attached to the
 * viewport's CONTAINER with capture: a `webglcontextlost` event does
 * not bubble, but capture-phase listeners on ancestors still receive
 * it, so this works even when Cornerstone/VTK creates the canvas
 * after this call. `preventDefault()` on the lost event is what
 * allows the context to be restored at all — without it the canvas
 * stays dead. The caller shows the message and offers recovery (see
 * Viewport / MprView); this helper only owns registration.
 * Returns a cleanup function that removes both listeners.
 */
export interface ContextLossCallbacks {
  onLost: (event: Event) => void;
  onRestored: () => void;
}

export function attachWebglContextLossHandler(
  container: HTMLElement,
  callbacks: ContextLossCallbacks,
): () => void {
  const onLost = (event: Event) => {
    // Allow restoration: a non-cancelled contextlost leaves the
    // canvas permanently dead.
    event.preventDefault();
    callbacks.onLost(event);
  };
  const onRestored = () => callbacks.onRestored();
  container.addEventListener('webglcontextlost', onLost, true);
  container.addEventListener('webglcontextrestored', onRestored, true);
  return () => {
    container.removeEventListener('webglcontextlost', onLost, true);
    container.removeEventListener('webglcontextrestored', onRestored, true);
  };
}

export function getSharedRenderingEngine(): RenderingEngine {
  if (!sharedEngine) {
    sharedEngine = new RenderingEngine(RENDERING_ENGINE_ID);
    if (debugHandlesEnabled()) {
      (window as unknown as Record<string, unknown>).__viaraRenderingEngine =
        sharedEngine;
      (window as unknown as Record<string, unknown>).__viaraCornerstoneCache =
        csCache;
    }
  }
  return sharedEngine;
}

export const MPR_RENDERING_ENGINE_ID = 'viaraMprRenderingEngine';

let sharedMprEngine: RenderingEngine | null = null;

/**
 * Persistent isolated RenderingEngine for MPR / 3D mounts (NEW-W3B-01 fix).
 * Reusing a single dedicated MPR RenderingEngine across mount/unmount cycles
 * allows Cornerstone3D's ContextPoolRenderingEngine to reuse its WebGL2
 * contexts instead of allocating a fresh context pool on every mount and
 * exhausting Chromium's 16-context limit (which previously evicted the Stack
 * engine's WebGL contexts). Individual viewports, actors, tool groups, and
 * cached volumes are still fully torn down on every unmount to preserve
 * strict patient/study isolation.
 */
export function createMprRenderingEngine(): RenderingEngine {
  if (
    sharedMprEngine &&
    !(sharedMprEngine as unknown as { hasBeenDestroyed?: boolean }).hasBeenDestroyed
  ) {
    if (debugHandlesEnabled()) {
      (window as unknown as Record<string, unknown>).__viaraRenderingEngine =
        sharedMprEngine;
    }
    return sharedMprEngine;
  }
  const mprEngine = new RenderingEngine(MPR_RENDERING_ENGINE_ID);
  sharedMprEngine = mprEngine;
  if (debugHandlesEnabled()) {
    (window as unknown as Record<string, unknown>).__viaraRenderingEngine =
      mprEngine;
  }
  return mprEngine;
}

export function destroyMprRenderingEngine(
  engine: RenderingEngine | null,
  options: { forceDestroy?: boolean } = {},
): void {
  if (!engine) return;
  if (options.forceDestroy) {
    try {
      engine.destroy();
    } catch {
      /* already destroyed */
    }
    if (sharedMprEngine === engine) {
      sharedMprEngine = null;
    }
  }
  if (debugHandlesEnabled() && sharedEngine) {
    (window as unknown as Record<string, unknown>).__viaraRenderingEngine =
      sharedEngine;
  }
}
