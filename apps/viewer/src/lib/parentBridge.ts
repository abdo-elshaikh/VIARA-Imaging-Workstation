/**
 * parentBridge.ts — Origin-validated postMessage bridge between an embedded
 * VIARA Imaging Workstation iframe and the authoritative VIARA RIS/PACS parent
 * shell (`PacsViewer.jsx`).
 *
 * Security invariants:
 *  - `parentOrigin` is parsed once from the launch URL fragment (`#parentOrigin=`)
 *    before the fragment is stripped and must be a strict `http:` or `https:` origin.
 *  - Every inbound message is rejected unless BOTH `event.origin === parentOrigin`
 *    AND `event.source === targetWindow`.
 *  - Every outbound message specifies exact `parentOrigin` (never `'*'`).
 *  - Renewed tokens are validated as non-empty strings and never logged.
 */

export interface RisStudyContext {
  patientName: string;
  patientId: string;
  accession: string;
  modality: string;
  studyDescription: string;
  studyDate?: string;
  examStatus: string;
  criticalResult: boolean;
  referringPhysician?: string;
}

export interface KeyImageRef {
  seriesInstanceUid: string;
  sopInstanceUid: string;
  frameNumber: number;
}

export interface NavigateToImagePayload extends KeyImageRef {
  studyInstanceUid: string;
  requestId: string;
}

export interface InsertMeasurementPayload {
  studyInstanceUid: string;
  seriesInstanceUid?: string;
  sopInstanceUid?: string;
  frameNumber?: number;
  measurementId: string;
  label: string;
  summary: string;
  unit?: string;
}

export interface ViewerStatusPayload {
  state: 'ready' | 'error';
  firstImageDurationMs?: number;
  renderCount?: number;
  message?: string;
}

export interface ParentBridgeHandlers {
  onTokenUpdate?: (token: string) => void;
  onStudyContext?: (context: RisStudyContext) => void;
  onKeyImagesUpdated?: (keyImages: KeyImageRef[]) => void;
  onNavigateToImage?: (req: NavigateToImagePayload) => boolean;
  onStatusRequest?: () => void;
}

export interface ParentBridge {
  readonly parentOrigin: string;
  sendViewerStatus: (payload: ViewerStatusPayload) => void;
  sendRequestStudyContext: () => void;
  sendBookmarkCurrentFrame: (payload: KeyImageRef & { studyInstanceUid: string }) => void;
  sendInsertMeasurement: (payload: InsertMeasurementPayload) => void;
  dispose: () => void;
}

/**
 * Parse and validate `#parentOrigin=<origin>` from a URL fragment string.
 * Returns normalized `origin` (e.g. `https://ris.viara.local`) or `null` if
 * absent, malformed, or not `http:` / `https:`.
 */
export function parseParentOriginFromFragment(hash: string): string | null {
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!cleaned) return null;
  const params = new URLSearchParams(cleaned);
  const raw = params.get('parentOrigin')?.trim();
  if (!raw || raw === '*' || raw === 'null') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.origin === 'null') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function sanitizeContext(raw: unknown): RisStudyContext | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  return {
    patientName: typeof c.patientName === 'string' ? c.patientName.slice(0, 200) : '',
    patientId: typeof c.patientId === 'string' ? c.patientId.slice(0, 100) : '',
    accession: typeof c.accession === 'string' ? c.accession.slice(0, 100) : '',
    modality: typeof c.modality === 'string' ? c.modality.slice(0, 40) : '',
    studyDescription: typeof c.studyDescription === 'string' ? c.studyDescription.slice(0, 200) : '',
    studyDate: typeof c.studyDate === 'string' ? c.studyDate.slice(0, 32) : undefined,
    examStatus: typeof c.examStatus === 'string' ? c.examStatus.slice(0, 64) : 'In Progress',
    criticalResult: Boolean(c.criticalResult),
    referringPhysician: typeof c.referringPhysician === 'string' ? c.referringPhysician.slice(0, 120) : undefined,
  };
}

/**
 * Create an origin-locked postMessage bridge to the parent RIS window.
 * Returns `null` if `parentOrigin` is invalid or `targetWindow` is missing / self.
 */
export function createParentBridge(
  parentOrigin: string | null,
  handlers: ParentBridgeHandlers,
  options: {
    win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
    targetWindow?: { postMessage: (message: unknown, targetOrigin: string) => void } | null;
  } = {},
): ParentBridge | null {
  if (!parentOrigin) return null;
  let validatedOrigin: string;
  try {
    const u = new URL(parentOrigin);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.origin === 'null') {
      return null;
    }
    validatedOrigin = u.origin;
  } catch {
    return null;
  }

  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const targetWindow =
    options.targetWindow !== undefined
      ? options.targetWindow
      : typeof window !== 'undefined' && window.parent !== window
        ? window.parent
        : null;

  if (!win || !targetWindow) return null;

  const post = (message: Record<string, unknown>) => {
    try {
      targetWindow.postMessage(message, validatedOrigin);
    } catch {
      /* parent window unavailable */
    }
  };

  const listener = (event: MessageEvent) => {
    if (event.origin !== validatedOrigin) return;
    if (event.source !== targetWindow) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

    switch (data.type) {
      case 'viara:viewer-token': {
        if (typeof data.token === 'string' && data.token.trim().length > 0) {
          handlers.onTokenUpdate?.(data.token.trim());
        }
        break;
      }
      case 'viara:study-context': {
        const ctx = sanitizeContext(data.context);
        if (ctx) handlers.onStudyContext?.(ctx);
        break;
      }
      case 'viara:key-images-updated': {
        if (Array.isArray(data.keyImages)) {
          const refs: KeyImageRef[] = data.keyImages
            .filter(
              (item): item is Record<string, unknown> =>
                Boolean(item) &&
                typeof item === 'object' &&
                typeof (item as Record<string, unknown>).seriesInstanceUid === 'string' &&
                typeof (item as Record<string, unknown>).sopInstanceUid === 'string',
            )
            .map((item) => ({
              seriesInstanceUid: String(item.seriesInstanceUid),
              sopInstanceUid: String(item.sopInstanceUid),
              frameNumber: Number(item.frameNumber || 1),
            }));
          handlers.onKeyImagesUpdated?.(refs);
        }
        break;
      }
      case 'viara:navigate-to-image': {
        if (
          typeof data.studyInstanceUid === 'string' &&
          typeof data.seriesInstanceUid === 'string' &&
          typeof data.sopInstanceUid === 'string' &&
          typeof data.requestId === 'string'
        ) {
          const ok = Boolean(
            handlers.onNavigateToImage?.({
              studyInstanceUid: data.studyInstanceUid,
              seriesInstanceUid: data.seriesInstanceUid,
              sopInstanceUid: data.sopInstanceUid,
              frameNumber: Number(data.frameNumber || 1),
              requestId: data.requestId,
            }),
          );
          post({
            type: 'viara:key-image-navigation-result',
            requestId: data.requestId,
            success: ok,
          });
        }
        break;
      }
      case 'viara:viewer-status-request': {
        handlers.onStatusRequest?.();
        break;
      }
      default:
        break;
    }
  };

  win.addEventListener('message', listener as EventListener);

  return {
    parentOrigin: validatedOrigin,
    sendViewerStatus: (payload) => post({ type: 'viara:viewer-status', ...payload }),
    sendRequestStudyContext: () => post({ type: 'viara:request-study-context' }),
    sendBookmarkCurrentFrame: (payload) =>
      post({ type: 'viara:bookmark-current-frame', ...payload }),
    sendInsertMeasurement: (payload) =>
      post({ type: 'viara:insert-measurement', ...payload }),
    dispose: () => {
      win.removeEventListener('message', listener as EventListener);
    },
  };
}
