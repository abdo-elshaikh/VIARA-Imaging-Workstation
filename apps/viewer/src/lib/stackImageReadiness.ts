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

export class StackImageReadiness {
  private stackGeneration = 0;
  private requestGeneration = 0;
  private studyIdentity = '';
  private imageIds: readonly string[] = [];
  private expectedImageId: string | null = null;
  private resolvedImage: object | null = null;
  private renderedImage: object | null = null;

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
    this.resetRequestEvidence();
    return this.currentToken();
  }

  beginRequest(imageId: string): StackRequestToken | null {
    if (!this.imageIds.includes(imageId)) return null;
    this.requestGeneration += 1;
    this.expectedImageId = imageId;
    this.resetRequestEvidence();
    return this.currentToken();
  }

  currentToken(): StackRequestToken | null {
    if (!this.expectedImageId) return null;
    return {
      stackGeneration: this.stackGeneration,
      requestGeneration: this.requestGeneration,
      studyIdentity: this.studyIdentity,
      imageId: this.expectedImageId,
    };
  }

  isCurrent(token: StackRequestToken): boolean {
    return (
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
    this.renderedImage = image;
    return true;
  }

  isRequestResolved(token: StackRequestToken): boolean {
    return this.isCurrent(token) && this.resolvedImage !== null;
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

    if (options.requestFailure?.imageId === token.imageId) {
      return {
        state: 'FAILED',
        imageId: token.imageId,
        reason: options.requestFailure.reason,
      };
    }

    if (!actualImageId || actualImageId !== token.imageId) {
      return { state: 'PENDING', imageId: token.imageId };
    }

    const cacheMatchesRequest =
      options.cachePresent &&
      options.cacheLoaded &&
      options.cacheImage === this.resolvedImage;
    if (cacheMatchesRequest && options.pixelError) {
      return {
        state: 'FAILED',
        imageId: token.imageId,
        reason: options.pixelError,
      };
    }
    if (
      !this.resolvedImage ||
      !cacheMatchesRequest ||
      this.renderedImage !== this.resolvedImage
    ) {
      return { state: 'PENDING', imageId: token.imageId };
    }
    return { state: 'READY_VALID', imageId: token.imageId };
  }

  private resetRequestEvidence() {
    this.resolvedImage = null;
    this.renderedImage = null;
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
  return current?.imageId === event.imageId
    ? current
    : readiness.beginRequest(event.imageId);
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
