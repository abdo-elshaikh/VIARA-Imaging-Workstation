import { describe, expect, it } from 'vitest';
import {
  beginRequestFromPreStackEvent,
  cacheAddedImage,
  observeRenderedImage,
  resolveRequestFromStackEvent,
  StackImageReadiness,
} from './stackImageReadiness';

const viewportId = 'viewport-1';
const imageIds = ['image-a', 'image-b'];

function stack(identity = 'patient-a') {
  const readiness = new StackImageReadiness();
  const token = readiness.beginStack(imageIds, 0, identity)!;
  return { readiness, token };
}

function stackEvent(imageId: string, imageIdIndex: number, image: object) {
  return { viewportId, imageId, imageIdIndex, image };
}

function renderedEvent() {
  return { viewportId, renderingEngineId: 'rendering-engine-1' };
}

describe('Cornerstone stack readiness event integration', () => {
  it('does not pass from cache insertion until a matching render event arrives', () => {
    const { readiness, token } = stack();
    const image = {};
    const resolved = resolveRequestFromStackEvent(
      readiness,
      stackEvent('image-a', 0, image),
      { viewportId, imageId: 'image-a', imageIndex: 0, image },
    );
    expect(resolved).toEqual(token);

    const cacheEvent = cacheAddedImage({
      image: { imageId: 'image-a', image },
    });
    expect(cacheEvent).toEqual({ imageId: 'image-a', image });
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: cacheEvent?.image,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('PENDING');

    expect(
      observeRenderedImage(
        readiness,
        renderedEvent(),
        { viewportId, imageId: 'image-a', imageIndex: 0, image },
      ),
    ).toEqual(token);
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: image,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('allows render-before-cache ordering but remains pending until cache identity matches', () => {
    const { readiness, token } = stack();
    const image = {};
    resolveRequestFromStackEvent(
      readiness,
      stackEvent('image-a', 0, image),
      { viewportId, imageId: 'image-a', imageIndex: 0, image },
    );
    observeRenderedImage(
      readiness,
      renderedEvent(),
      { viewportId, imageId: 'image-a', imageIndex: 0, image },
    );

    expect(
      readiness.evaluate(token, 'image-a', {
        cachePresent: false,
        cacheLoaded: false,
      }).state,
    ).toBe('PENDING');
    const cacheEvent = cacheAddedImage({
      image: { imageId: 'image-a', image },
    });
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: cacheEvent?.image,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('binds user-driven pre-stack events only to the matching viewport and stack index', () => {
    const { readiness, token } = stack();

    expect(
      beginRequestFromPreStackEvent(
        readiness,
        { viewportId, imageId: 'image-b', imageIdIndex: 1 },
        viewportId,
        imageIds,
      )?.imageId,
    ).toBe('image-b');
    expect(readiness.isCurrent(token)).toBe(false);
    expect(
      beginRequestFromPreStackEvent(
        readiness,
        { viewportId: 'other-viewport', imageId: 'image-a', imageIdIndex: 0 },
        viewportId,
        imageIds,
      ),
    ).toBeNull();
    expect(
      beginRequestFromPreStackEvent(
        readiness,
        { viewportId, imageId: 'image-a', imageIdIndex: 1 },
        viewportId,
        imageIds,
      ),
    ).toBeNull();
  });

  it('rejects stale same-ID stack and render callbacks by image-object identity', () => {
    const { readiness } = stack();
    const staleImage = {};
    const activeImage = {};
    const token = readiness.beginRequest('image-a')!;

    observeRenderedImage(
      readiness,
      renderedEvent(),
      { viewportId, imageId: 'image-a', imageIndex: 0, image: staleImage },
    );
    expect(
      resolveRequestFromStackEvent(
        readiness,
        stackEvent('image-a', 0, staleImage),
        { viewportId, imageId: 'image-a', imageIndex: 0, image: activeImage },
      ),
    ).toBeNull();
    expect(
      resolveRequestFromStackEvent(
        readiness,
        stackEvent('image-a', 0, activeImage),
        { viewportId, imageId: 'image-a', imageIndex: 0, image: activeImage },
      ),
    ).toEqual(token);

    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: activeImage,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('PENDING');
    observeRenderedImage(
      readiness,
      renderedEvent(),
      { viewportId, imageId: 'image-a', imageIndex: 0, image: activeImage },
    );
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: activeImage,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('keeps a failed request separate from the still-displayed prior image', () => {
    const { readiness } = stack();
    const token = readiness.beginRequest('image-b')!;

    expect(
      readiness.evaluate(token, 'image-a', {
        cachePresent: true,
        cacheLoaded: true,
        requestFailure: {
          imageId: 'image-b',
          reason: 'decoder rejected the active request',
        },
      }),
    ).toEqual({
      state: 'FAILED',
      imageId: 'image-b',
      reason: 'decoder rejected the active request',
    });
  });
});
