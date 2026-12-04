import { describe, expect, it } from 'vitest';
import { resolveStackFrameIdentity } from './stackFrameIdentity';

describe('resolveStackFrameIdentity', () => {
  it('rejects a stale image ID from a previous study', () => {
    const newerStudy = [
      { imageId: 'dicomfile:200' },
      { imageId: 'dicomfile:201' },
    ];

    expect(resolveStackFrameIdentity(newerStudy, 'dicomfile:0', 0)).toEqual({
      index: -1,
      image: null,
    });
  });

  it('resolves the exact current image ID after re-import', () => {
    const newerStudy = [
      { imageId: 'dicomfile:200' },
      { imageId: 'dicomfile:201' },
    ];

    expect(resolveStackFrameIdentity(newerStudy, 'dicomfile:201', 0)).toEqual({
      index: 1,
      image: newerStudy[1],
    });
  });

  it('uses fallback only when no actual image ID is available', () => {
    const stack = [{ imageId: 'dicomfile:200' }];
    expect(resolveStackFrameIdentity(stack, null, 0)).toEqual({
      index: 0,
      image: stack[0],
    });
  });
});
