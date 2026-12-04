import { describe, expect, it } from 'vitest';
import {
  beginRequestFromPreStackEvent,
  cacheAddedImage,
  observeRenderedImage,
  resolveRequestFromStackEvent,
  StackImageReadiness,
} from './stackImageReadiness';

const viewportId = 'viewport-1';
const imageIds = ['image-a', 'image-b', 'image-c'];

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

describe('Cornerstone stack readiness deterministic integration scenarios (F-002)', () => {
  it('1. setStack resolves before cache insertion without false readiness', () => {
    const { readiness, token } = stack();
    const image = { imageId: 'image-a', rows: 4, columns: 4 };
    readiness.markRequestResolved(token, 'image-a', image);

    expect(
      readiness.evaluate(token, 'image-a', {
        cachePresent: false,
        cacheLoaded: false,
      }).state,
    ).toBe('PENDING');

    readiness.markCacheInserted(token, 'image-a', image);
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: image,
        cachePresent: true,
        cacheLoaded: true,
        pixelError: null,
      }).state,
    ).toBe('PENDING');

    observeRenderedImage(readiness, renderedEvent(), {
      viewportId,
      imageId: 'image-a',
      imageIndex: 0,
      image,
    });
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: image,
        cachePresent: true,
        cacheLoaded: true,
        pixelError: null,
      }).state,
    ).toBe('READY_VALID');
    expect(readiness.getStatus()).toMatchObject({
      decodeCompleted: true,
      cacheInserted: true,
      pixelValidated: true,
      renderConfirmed: true,
      failedReason: null,
      cancelled: false,
    });
  });

  it('2. cache insertion before rendering never promotes readiness', () => {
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
    readiness.markCacheInserted(token, cacheEvent!.imageId, cacheEvent!.image);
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

  it('3. rendering before cache insertion stays pending until cache matches', () => {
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
    })!;
    readiness.markCacheInserted(token, cacheEvent.imageId, cacheEvent.image);
    expect(
      readiness.evaluate(token, 'image-a', {
        cacheImage: cacheEvent.image,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('4. rejected current request stays FAILED even when prior image remains displayed and render events arrive', () => {
    const { readiness } = stack();
    const imgA = { frame: 0 };
    const tokenA = readiness.currentToken()!;
    readiness.markRequestResolved(tokenA, 'image-a', imgA);
    readiness.markCacheInserted(tokenA, 'image-a', imgA);
    readiness.markRendered(tokenA, 'image-a', imgA);
    expect(
      readiness.evaluate(tokenA, 'image-a', {
        cacheImage: imgA,
        cachePresent: true,
        cacheLoaded: true,
        pixelError: null,
      }).state,
    ).toBe('READY_VALID');

    const tokenB = readiness.beginRequest('image-b')!;
    readiness.markFailed(tokenB, 'image-b', 'decoder rejected setImageIdIndex');

    // Prior image-a is still displayed; failure on image-b MUST remain visible
    expect(
      readiness.evaluate(tokenB, 'image-a', {
        cacheImage: imgA,
        cachePresent: true,
        cacheLoaded: true,
      }),
    ).toEqual({
      state: 'FAILED',
      imageId: 'image-b',
      reason: 'decoder rejected setImageIdIndex',
    });

    // Subsequent unrelated render callback while image-a is on screen MUST NOT clear failure
    observeRenderedImage(readiness, renderedEvent(), {
      viewportId,
      imageId: 'image-a',
      imageIndex: 0,
      image: imgA,
    });
    expect(
      readiness.evaluate(tokenB, 'image-a', {
        cacheImage: imgA,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('FAILED');
  });

  it('5. stale rejection after a newer study is loaded evaluates to STALE and cannot overwrite newer FAILED/READY state', () => {
    const { readiness, token: staleToken } = stack('study-1');
    const newToken = readiness.beginStack(['image-c'], 0, 'study-2')!;
    const newImg = {};

    expect(readiness.markFailed(staleToken, staleToken.imageId, 'late failure')).toBe(false);
    expect(
      readiness.evaluate(staleToken, 'image-a', {
        cachePresent: false,
        cacheLoaded: false,
        requestFailure: { imageId: staleToken.imageId, reason: 'late failure' },
      }).state,
    ).toBe('STALE');

    readiness.markRequestResolved(newToken, 'image-c', newImg);
    readiness.markRendered(newToken, 'image-c', newImg);
    expect(
      readiness.evaluate(newToken, 'image-c', {
        cacheImage: newImg,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('6. stale render event after study replacement cannot mark new study rendered', () => {
    const { readiness } = stack('study-1');
    const staleImg = { s: 1 };
    const newToken = readiness.beginStack(['image-a'], 0, 'study-2')!;
    const newImg = { s: 2 };

    readiness.markRequestResolved(newToken, 'image-a', newImg);
    // Stale render with staleImg from study-1
    readiness.markRendered(newToken, 'image-a', staleImg);
    expect(
      readiness.evaluate(newToken, 'image-a', {
        cacheImage: newImg,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('PENDING');

    // Genuine render of study-2 image
    readiness.markRendered(newToken, 'image-a', newImg);
    expect(
      readiness.evaluate(newToken, 'image-a', {
        cacheImage: newImg,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('7. repeated requests using the same image-ID string mint distinct request generations', () => {
    const { readiness } = stack('study-1');
    const img1 = { attempt: 1 };
    const img2 = { attempt: 2 };
    const t1 = readiness.currentToken()!;

    // Complete request 1
    readiness.markRequestResolved(t1, 'image-a', img1);
    readiness.markRendered(t1, 'image-a', img1);
    expect(
      readiness.evaluate(t1, 'image-a', {
        cacheImage: img1,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');

    // Re-trigger via pre-stack for the SAME image-a string -> MUST NOT reuse t1!
    const t2 = beginRequestFromPreStackEvent(
      readiness,
      { viewportId, imageId: 'image-a', imageIdIndex: 0 },
      viewportId,
      imageIds,
    )!;
    expect(t2.requestGeneration).toBeGreaterThan(t1.requestGeneration);
    expect(readiness.isCurrent(t1)).toBe(false);

    // Matching string alone with old img1 must NOT satisfy t2
    expect(readiness.markRequestResolved(t1, 'image-a', img1)).toBe(false);
    readiness.markRequestResolved(t2, 'image-a', img2);
    readiness.markRendered(t2, 'image-a', img1);
    expect(
      readiness.evaluate(t2, 'image-a', {
        cacheImage: img2,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('PENDING');

    readiness.markRendered(t2, 'image-a', img2);
    expect(
      readiness.evaluate(t2, 'image-a', {
        cacheImage: img2,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('8. persistent cache absence remains PENDING without fabricating a decode failure', () => {
    const { readiness, token } = stack();
    const img = {};
    readiness.markRequestResolved(token, 'image-a', img);
    readiness.markRendered(token, 'image-a', img);

    for (let i = 0; i < 5; i++) {
      expect(
        readiness.evaluate(token, 'image-a', {
          cachePresent: false,
          cacheLoaded: false,
        }).state,
      ).toBe('PENDING');
    }
  });

  it('9. invalid decoded pixel count transitions matched image cleanly to FAILED', () => {
    const { readiness, token } = stack();
    const img = {};
    readiness.markRequestResolved(token, 'image-a', img);
    readiness.markRendered(token, 'image-a', img);

    const res = readiness.evaluate(token, 'image-a', {
      cacheImage: img,
      cachePresent: true,
      cacheLoaded: true,
      pixelError: 'decoded pixel buffer has 128 values, expected 262144',
    });
    expect(res).toEqual({
      state: 'FAILED',
      imageId: 'image-a',
      reason: 'decoded pixel buffer has 128 values, expected 262144',
    });
    expect(readiness.getStatus().pixelValidated).toBe(false);
  });

  it('10. rapid frame navigation binds pre-stack only to valid viewport/index and supersedes older tokens', () => {
    const { readiness, token: t0 } = stack();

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

    const t1 = beginRequestFromPreStackEvent(
      readiness,
      { viewportId, imageId: 'image-b', imageIdIndex: 1 },
      viewportId,
      imageIds,
    )!;
    const t2 = beginRequestFromPreStackEvent(
      readiness,
      { viewportId, imageId: 'image-c', imageIdIndex: 2 },
      viewportId,
      imageIds,
    )!;

    expect(t1.imageId).toBe('image-b');
    expect(t2.imageId).toBe('image-c');
    expect(readiness.isCurrent(t0)).toBe(false);
    expect(readiness.isCurrent(t1)).toBe(false);
    expect(readiness.isCurrent(t2)).toBe(true);
  });

  it('11. rapid close and reopen marks cancelled token STALE and permits clean reopen', () => {
    const { readiness, token: open1 } = stack('patient-a');
    expect(readiness.markCancelled(open1)).toBe(true);
    expect(readiness.currentToken()).toBeNull();
    expect(readiness.evaluate(open1, 'image-a', { cachePresent: false, cacheLoaded: false }).state).toBe('STALE');

    const open2 = readiness.beginStack(imageIds, 0, 'patient-a')!;
    expect(open2.stackGeneration).toBeGreaterThan(open1.stackGeneration);
    const img = {};
    readiness.markRequestResolved(open2, 'image-a', img);
    readiness.markRendered(open2, 'image-a', img);
    expect(
      readiness.evaluate(open2, 'image-a', {
        cacheImage: img,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });

  it('12. repeated import of identical studies increments stackGeneration cleanly', () => {
    const { readiness, token: firstImport } = stack('patient-a|study-1|series-1');
    const secondImport = readiness.beginStack(imageIds, 0, 'patient-a|study-1|series-1')!;
    expect(secondImport.stackGeneration).toBe(firstImport.stackGeneration + 1);
    expect(readiness.isCurrent(firstImport)).toBe(false);
  });

  it('13. different-patient study transition isolates prior patient readiness callbacks', () => {
    const { readiness, token: patientA } = stack('patient-a');
    const patientB = readiness.beginStack(['image-c'], 0, 'patient-b')!;
    const imgA = { p: 'A' };
    const imgB = { p: 'B' };

    expect(readiness.markRequestResolved(patientA, 'image-a', imgA)).toBe(false);
    expect(readiness.markCacheInserted(patientA, 'image-a', imgA)).toBe(false);
    expect(readiness.markRendered(patientA, 'image-a', imgA)).toBe(false);

    readiness.markRequestResolved(patientB, 'image-c', imgB);
    readiness.markCacheInserted(patientB, 'image-c', imgB);
    readiness.markRendered(patientB, 'image-c', imgB);
    expect(
      readiness.evaluate(patientB, 'image-c', {
        cacheImage: imgB,
        cachePresent: true,
        cacheLoaded: true,
      }).state,
    ).toBe('READY_VALID');
  });
});
