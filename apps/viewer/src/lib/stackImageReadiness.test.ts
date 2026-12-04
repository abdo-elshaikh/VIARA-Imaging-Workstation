import { describe, expect, it } from 'vitest';
import {
  cacheAddedImage,
  StackImageReadiness,
  type StackRequestToken,
} from './stackImageReadiness';

function stack(identity = 'patient-a') {
  const lifecycle = new StackImageReadiness();
  const token = lifecycle.beginStack(
    ['image-a', 'image-b'],
    0,
    identity,
  )!;
  return { lifecycle, token };
}

function cached(
  lifecycle: StackImageReadiness,
  token: StackRequestToken,
  imageId = token.imageId,
  image: object = {},
) {
  return lifecycle.evaluate(token, imageId, {
    cacheImage: image,
    cachePresent: true,
    cacheLoaded: true,
  });
}

describe('StackImageReadiness', () => {
  it('requires render evidence after request resolution and cache insertion', () => {
    const { lifecycle, token } = stack();
    const image = {};

    expect(lifecycle.markRequestResolved(token, token.imageId, image)).toBe(true);
    expect(cached(lifecycle, token, token.imageId, image).state).toBe('PENDING');

    expect(lifecycle.markRendered(token, token.imageId, image)).toBe(true);
    expect(cached(lifecycle, token, token.imageId, image).state).toBe(
      'READY_VALID',
    );
  });

  it('does not treat a cache-added event as render confirmation', () => {
    const { lifecycle, token } = stack();
    const image = {};
    lifecycle.markRequestResolved(token, token.imageId, image);

    const eventImage = cacheAddedImage({
      image: { imageId: token.imageId, image },
    });
    expect(eventImage).toEqual({ imageId: token.imageId, image });
    expect(cached(lifecycle, token, token.imageId, image).state).toBe(
      'PENDING',
    );

    lifecycle.markRendered(token, token.imageId, image);
    expect(cached(lifecycle, token, token.imageId, image).state).toBe(
      'READY_VALID',
    );
  });

  it('handles render before cache insertion without promoting readiness', () => {
    const { lifecycle, token } = stack();
    const image = {};
    lifecycle.markRequestResolved(token, token.imageId, image);
    lifecycle.markRendered(token, token.imageId, image);

    expect(
      lifecycle.evaluate(token, token.imageId, {
        cachePresent: false,
        cacheLoaded: false,
      }).state,
    ).toBe('PENDING');
    expect(
      cached(lifecycle, token, token.imageId, image).state,
    ).toBe('READY_VALID');
  });

  it('keeps a current setStack rejection when no image is displayed yet', () => {
    const { lifecycle, token } = stack();

    expect(
      lifecycle.evaluate(token, null, {
        cachePresent: false,
        cacheLoaded: false,
        requestFailure: {
          imageId: token.imageId,
          reason: 'decoder rejected setStack',
        },
      }),
    ).toEqual({
      state: 'FAILED',
      imageId: token.imageId,
      reason: 'decoder rejected setStack',
    });
  });

  it('keeps a current setImageIdIndex rejection when the prior image remains displayed', () => {
    const { lifecycle } = stack();
    const token = lifecycle.beginRequest('image-b')!;

    expect(
      lifecycle.evaluate(token, 'image-a', {
        cachePresent: true,
        cacheLoaded: true,
        requestFailure: {
          imageId: token.imageId,
          reason: 'decoder rejected setImageIdIndex',
        },
      }),
    ).toEqual({
      state: 'FAILED',
      imageId: 'image-b',
      reason: 'decoder rejected setImageIdIndex',
    });
  });

  it('ignores a stale rejected request after a newer study is ready', () => {
    const { lifecycle, token: staleRequest } = stack();
    const image = {};
    const current = lifecycle.beginStack(['image-b'], 0, 'patient-b')!;

    expect(
      lifecycle.evaluate(staleRequest, 'image-a', {
        cachePresent: false,
        cacheLoaded: false,
        requestFailure: {
          imageId: staleRequest.imageId,
          reason: 'old decoder rejection',
        },
      }).state,
    ).toBe('STALE');

    lifecycle.markRequestResolved(current, current.imageId, image);
    lifecycle.markRendered(current, current.imageId, image);
    expect(cached(lifecycle, current, current.imageId, image).state).toBe(
      'READY_VALID',
    );
  });

  it('rejects a render from an earlier request even when image IDs are reused', () => {
    const { lifecycle } = stack();
    const oldImage = {};
    const currentImage = {};
    const first = lifecycle.currentToken()!;
    lifecycle.markRequestResolved(first, first.imageId, oldImage);
    const next = lifecycle.beginRequest(first.imageId)!;

    lifecycle.markRendered(next, next.imageId, oldImage);
    lifecycle.markRequestResolved(next, next.imageId, currentImage);
    expect(cached(lifecycle, next, next.imageId, currentImage).state).toBe(
      'PENDING',
    );

    lifecycle.markRendered(next, next.imageId, currentImage);
    expect(cached(lifecycle, next, next.imageId, currentImage).state).toBe(
      'READY_VALID',
    );
  });

  it('ignores a cache entry from an earlier same-ID request', () => {
    const { lifecycle } = stack();
    const token = lifecycle.currentToken()!;
    const oldImage = {};
    const currentImage = {};
    lifecycle.markRequestResolved(token, token.imageId, currentImage);
    lifecycle.markRendered(token, token.imageId, currentImage);

    expect(cached(lifecycle, token, token.imageId, oldImage).state).toBe(
      'PENDING',
    );
    expect(cached(lifecycle, token, token.imageId, currentImage).state).toBe(
      'READY_VALID',
    );
  });

  it('preserves wrong-pixel-count detection for the exact loaded image', () => {
    const { lifecycle, token } = stack();
    const image = {};
    lifecycle.markRequestResolved(token, token.imageId, image);

    expect(
      lifecycle.evaluate(token, token.imageId, {
        cacheImage: image,
        cachePresent: true,
        cacheLoaded: true,
        pixelError: 'pixel count mismatch',
      }),
    ).toEqual({
      state: 'FAILED',
      imageId: token.imageId,
      reason: 'pixel count mismatch',
    });
  });

  it('keeps a persistent cache miss pending rather than inventing a decode failure', () => {
    const { lifecycle, token } = stack();
    const image = {};
    lifecycle.markRequestResolved(token, token.imageId, image);
    lifecycle.markRendered(token, token.imageId, image);

    const pending = {
      cachePresent: false,
      cacheLoaded: false,
    };
    expect(lifecycle.evaluate(token, token.imageId, pending).state).toBe(
      'PENDING',
    );
    expect(lifecycle.evaluate(token, token.imageId, pending).state).toBe(
      'PENDING',
    );
  });

  it('invalidates pending decode and render callbacks when a study is reopened', () => {
    const { lifecycle, token } = stack();
    const current = lifecycle.beginStack(['image-b'], 0, 'patient-b')!;

    expect(lifecycle.isCurrent(token)).toBe(false);
    expect(lifecycle.markRequestResolved(token, token.imageId, {})).toBe(false);
    expect(lifecycle.markRendered(token, token.imageId, {})).toBe(false);
    expect(lifecycle.evaluate(token, token.imageId, {
      cachePresent: false,
      cacheLoaded: false,
    }).state).toBe('STALE');
    expect(cached(lifecycle, current, current.imageId, {}).state).toBe(
      'PENDING',
    );
  });

  it('isolates patient identity across rapid study changes', () => {
    const { lifecycle } = stack('patient-a');
    const patientA = lifecycle.currentToken()!;
    const patientB = lifecycle.beginStack(['image-b'], 0, 'patient-b')!;
    const patientC = lifecycle.beginStack(['image-c'], 0, 'patient-c')!;
    const currentImage = {};

    expect(lifecycle.isCurrent(patientA)).toBe(false);
    expect(lifecycle.isCurrent(patientB)).toBe(false);
    lifecycle.markRequestResolved(patientC, patientC.imageId, currentImage);
    lifecycle.markRendered(patientC, patientC.imageId, currentImage);
    expect(cached(lifecycle, patientC, patientC.imageId, currentImage).state).toBe(
      'READY_VALID',
    );
  });

  it('supersedes prior frame requests within the active stack', () => {
    const { lifecycle } = stack();
    const firstRequest = lifecycle.currentToken()!;
    const secondRequest = lifecycle.beginRequest('image-b') as StackRequestToken;

    expect(lifecycle.isCurrent(firstRequest)).toBe(false);
    expect(
      lifecycle.evaluate(firstRequest, 'image-a', {
        cachePresent: false,
        cacheLoaded: false,
      }).state,
    ).toBe('STALE');
    expect(cached(lifecycle, secondRequest).state).toBe('PENDING');
  });
});
