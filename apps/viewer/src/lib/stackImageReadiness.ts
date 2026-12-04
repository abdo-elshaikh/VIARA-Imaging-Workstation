export type ImageReadiness =
  | { state: 'PENDING'; imageId: string }
  | { state: 'READY_VALID'; imageId: string }
  | { state: 'STALE'; imageId: string | null }
  | { state: 'FAILED'; imageId: string; reason: string };

export interface StackRequestToken {
  stackGeneration: number;
  requestGeneration: number;
  studyIdentity: string;
  imageId: string;
}

export interface StackRequestFailure {
  imageId: string;
  reason: string;
}

export interface StackViewportSnapshot {
  viewportId: string;
  imageId: string | null | undefined;
  imageIndex: number;
  image: object | null | undefined;
}

export interface StackReadinessStatus {
  studyIdentity: string;
  stackGeneration: number;
  requestGeneration: number;
  expectedImageId: string | null;
  actualDisplayedImageId: string | null;
  decodeCompleted: boolean;
  cacheInserted: boolean;
  pixelValidated: boolean;
  renderConfirmed: boolean;
  failedReason: string | null;
  cancelled: boolean;
}

export class StackImageReadiness {
  private stackGeneration = 0;
  private requestGeneration = 0;
  private studyIdentity = '';
  private imageIds: readonly string[] = [];
  private expectedImageId: string | null = null;
  private actualDisplayedImageId: string | null = null;
  private resolvedImage: object | null = null;
  private cachedImage: object | null = null;
  private renderedImage: object | null = null;
  private decodeCompleted = false;
  private cacheInserted = false;
  private pixelValidationState: 'unknown' | 'valid' | 'invalid' = 'unknown';
  private renderConfirmed = false;
  private failedReason: string | null = null;
  private cancelled = false;

  beginStack(
    imageIds: readonly string[],
    initialIndex: number,
    studyIdentity: string,
  ): StackRequestToken | null {
    this.stackGeneration += 1;
    this.requestGeneration += 1;
    this.studyIdentity = studyIdentity;
    this.imageIds = [...imageIds];
    this.expectedImageId = imageIds[initialIndex] ?? null;
    this.cancelled = false;
    this.resetRequestEvidence();
    return this.currentToken();
  }

  beginRequest(imageId: string): StackRequestToken | null {
    if (!this.imageIds.includes(imageId)) return null;
    this.requestGeneration += 1;
    this.expectedImageId = imageId;
    this.cancelled = false;
    this.resetRequestEvidence();
    return this.currentToken();
  }

  currentToken(): StackRequestToken | null {
    if (!this.expectedImageId || this.cancelled) return null;
    return {
      stackGeneration: this.stackGeneration,
      requestGeneration: this.requestGeneration,
      studyIdentity: this.studyIdentity,
      imageId: this.expectedImageId,
    };
  }

  isCurrent(token: StackRequestToken): boolean {
    return (
      !this.cancelled &&
      token.stackGeneration === this.stackGeneration &&
      token.requestGeneration === this.requestGeneration &&
      token.studyIdentity === this.studyIdentity &&
      token.imageId === this.expectedImageId
    );
  }

  markRequestResolved(
    token: StackRequestToken,
    imageId: string,
    image: object | null | undefined,
  ): boolean {
    if (
      !this.isCurrent(token) ||
      token.imageId !== imageId ||
      !image
    ) {
      return false;
    }
    this.resolvedImage = image;
    this.decodeCompleted = true;
    return true;
  }

  markCacheInserted(
    token: StackRequestToken,
    imageId: string,
    image: object | null | undefined,
  ): boolean {
    if (
      !this.isCurrent(token) ||
      token.imageId !== imageId ||
      !image
    ) {
      return false;
    }
    this.cachedImage = image;
    this.cacheInserted = true;
    return true;
  }

  markPixelValidated(
    token: StackRequestToken,
    valid: boolean,
    errorReason?: string | null,
  ): boolean {
    if (!this.isCurrent(token)) {
      return false;
    }
    this.pixelValidationState = valid ? 'valid' : 'invalid';
    if (!valid && errorReason) {
      this.failedReason = errorReason;
    }
    return true;
  }

  markRendered(
    token: StackRequestToken,
    actualImageId: string | null | undefined,
    image: object | null | undefined,
  ): boolean {
    if (
      !this.isCurrent(token) ||
      actualImageId !== token.imageId ||
      !image
    ) {
      return false;
    }
    this.actualDisplayedImageId = actualImageId;
    this.renderedImage = image;
    this.renderConfirmed = true;
    return true;
  }

  markFailed(
    token: StackRequestToken,
    imageId: string,
    reason: string,
  ): boolean {
    if (!this.isCurrent(token) || token.imageId !== imageId) {
      return false;
    }
    this.failedReason = reason;
    return true;
  }

  markCancelled(token: StackRequestToken): boolean {
    if (!this.isCurrent(token)) {
      return false;
    }
    this.cancelled = true;
    return true;
  }

  isRequestResolved(token: StackRequestToken): boolean {
    return this.isCurrent(token) && this.decodeCompleted && this.resolvedImage !== null;
  }

  hasInFlightRequest(): boolean {
    return (
      !this.cancelled &&
      this.expectedImageId !== null &&
      !this.decodeCompleted &&
      this.failedReason === null
    );
  }

  getStatus(): StackReadinessStatus {
    return {
      studyIdentity: this.studyIdentity,
      stackGeneration: this.stackGeneration,
      requestGeneration: this.requestGeneration,
      expectedImageId: this.expectedImageId,
      actualDisplayedImageId: this.actualDisplayedImageId,
      decodeCompleted: this.decodeCompleted,
      cacheInserted: this.cacheInserted,
      pixelValidated: this.pixelValidationState === 'valid',
      renderConfirmed: this.renderConfirmed,
      failedReason: this.failedReason,
      cancelled: this.cancelled,
    };
  }

  evaluate(
    token: StackRequestToken,
    actualImageId: string | null | undefined,
    options: {
      cacheImage?: object | null;
      cachePresent: boolean;
      cacheLoaded: boolean;
      pixelError?: string | null;
      requestFailure?: StackRequestFailure | null;
    },
  ): ImageReadiness {
    if (!this.isCurrent(token)) {
      return { state: 'STALE', imageId: actualImageId ?? null };
    }

    if (actualImageId !== undefined) {
      this.actualDisplayedImageId = actualImageId ?? null;
    }

    if (options.requestFailure?.imageId === token.imageId) {
      this.failedReason = options.requestFailure.reason;
    }

    if (this.failedReason !== null) {
      return {
        state: 'FAILED',
        imageId: token.imageId,
        reason: this.failedReason,
      };
    }

    if (!actualImageId || actualImageId !== token.imageId) {
      return { state: 'PENDING', imageId: token.imageId };
    }

    const cacheMatchesRequest =
      options.cachePresent &&
      options.cacheLoaded &&
      options.cacheImage === this.resolvedImage &&
      (!this.cachedImage || this.cachedImage === this.resolvedImage);

    if (cacheMatchesRequest && options.pixelError) {
      this.pixelValidationState = 'invalid';
      this.failedReason = options.pixelError;
      return {
        state: 'FAILED',
        imageId: token.imageId,
        reason: options.pixelError,
      };
    }

    if (this.pixelValidationState === 'invalid') {
      return {
        state: 'FAILED',
        imageId: token.imageId,
        reason: this.failedReason ?? 'invalid pixel data',
      };
    }

    if (
      cacheMatchesRequest &&
      options.pixelError === undefined &&
      this.pixelValidationState === 'unknown'
    ) {
      // Backwards compatibility when pure callers evaluate cached valid images without explicit pixelError arg
      this.pixelValidationState = 'valid';
    } else if (cacheMatchesRequest && options.pixelError === null) {
      this.pixelValidationState = 'valid';
    }

    if (
      !this.decodeCompleted ||
      !this.resolvedImage ||
      !cacheMatchesRequest ||
      !this.renderConfirmed ||
      this.renderedImage !== this.resolvedImage ||
      this.pixelValidationState !== 'valid'
    ) {
      return { state: 'PENDING', imageId: token.imageId };
    }

    this.cacheInserted = true;
    return { state: 'READY_VALID', imageId: token.imageId };
  }

  private resetRequestEvidence() {
    this.actualDisplayedImageId = null;
    this.resolvedImage = null;
    this.cachedImage = null;
    this.renderedImage = null;
    this.decodeCompleted = false;
    this.cacheInserted = false;
    this.pixelValidationState = 'unknown';
    this.renderConfirmed = false;
    this.failedReason = null;
  }
}

export function cacheAddedImage(detail: unknown): {
  imageId: string;
  image: object;
} | null {
  if (!detail || typeof detail !== 'object') return null;
  const cachedImage = (detail as { image?: unknown }).image;
  if (!cachedImage || typeof cachedImage !== 'object') return null;
  const imageId = (cachedImage as { imageId?: unknown }).imageId;
  const image = (cachedImage as { image?: unknown }).image;
  if (typeof imageId !== 'string' || !image || typeof image !== 'object') {
    return null;
  }
  return { imageId, image };
}

export function beginRequestFromPreStackEvent(
  readiness: StackImageReadiness,
  detail: unknown,
  viewportId: string,
  imageIds: readonly string[],
): StackRequestToken | null {
  if (!detail || typeof detail !== 'object') return null;
  const event = detail as {
    imageId?: unknown;
    imageIdIndex?: unknown;
    viewportId?: unknown;
  };
  if (
    event.viewportId !== viewportId ||
    typeof event.imageId !== 'string' ||
    typeof event.imageIdIndex !== 'number' ||
    !Number.isInteger(event.imageIdIndex) ||
    imageIds[event.imageIdIndex] !== event.imageId
  ) {
    return null;
  }
  const current = readiness.currentToken();
  // Only adopt the already-pending token when an active request for this
  // exact stack/request generation is still in flight; repeated or post-failure
  // / post-completion triggers for the same imageId string MUST mint a fresh request token.
  if (
    current &&
    current.imageId === event.imageId &&
    readiness.hasInFlightRequest()
  ) {
    return current;
  }
  return readiness.beginRequest(event.imageId);
}

export function resolveRequestFromStackEvent(
  readiness: StackImageReadiness,
  detail: unknown,
  snapshot: StackViewportSnapshot,
): StackRequestToken | null {
  if (!detail || typeof detail !== 'object') return null;
  const event = detail as {
    image?: unknown;
    imageId?: unknown;
    imageIdIndex?: unknown;
    viewportId?: unknown;
  };
  if (
    event.viewportId !== snapshot.viewportId ||
    typeof event.imageId !== 'string' ||
    typeof event.imageIdIndex !== 'number' ||
    !Number.isInteger(event.imageIdIndex) ||
    !event.image ||
    typeof event.image !== 'object' ||
    event.imageId !== snapshot.imageId ||
    event.imageIdIndex !== snapshot.imageIndex ||
    event.image !== snapshot.image
  ) {
    return null;
  }
  const token = readiness.currentToken();
  if (
    !token ||
    token.imageId !== event.imageId ||
    !readiness.markRequestResolved(token, event.imageId, event.image)
  ) {
    return null;
  }
  return token;
}

export function observeRenderedImage(
  readiness: StackImageReadiness,
  detail: unknown,
  snapshot: StackViewportSnapshot,
): StackRequestToken | null {
  if (!detail || typeof detail !== 'object') return null;
  const event = detail as { viewportId?: unknown };
  const token = readiness.currentToken();
  if (
    event.viewportId !== snapshot.viewportId ||
    !token ||
    token.imageId !== snapshot.imageId ||
    !readiness.markRendered(token, snapshot.imageId, snapshot.image)
  ) {
    return null;
  }
  return token;
}
