import { describe, expect, it } from 'vitest';
import { storeInstances } from './dicomweb';

function fakeDcm(tag: number): Uint8Array {
  const b = new Uint8Array(16);
  b[0] = tag & 0xff;
  return b;
}

describe('F-013 — STOW-RS multi-chunk partial-result preservation', () => {
  it('preserves confirmed chunk-1 receipts when chunk 2 fails HTTP 500 and leaves chunk 3 unattempted', async () => {
    let call = 0;
    const fetchFn = (async () => {
      call++;
      if (call === 1) {
        return new Response(
          JSON.stringify({
            '00081199': {
              vr: 'SQ',
              Value: [
                { '00081155': { vr: 'UI', Value: ['1.2.3.1'] } },
                { '00081155': { vr: 'UI', Value: ['1.2.3.2'] } },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/dicom+json' } },
        );
      }
      return new Response('Internal PACS Error', { status: 500 });
    }) as unknown as typeof fetch;

    const result = await storeInstances(
      'http://pacs.local/dicom-web',
      undefined,
      [fakeDcm(1), fakeDcm(2), fakeDcm(3), fakeDcm(4), fakeDcm(5)],
      {
        maxBatchCount: 2,
        retries: 0,
        fetchImpl: fetchFn,
      },
    );

    expect(call).toBe(2); // Chunk 3 never submitted after chunk 2 hard error
    expect(result.outcome).toBe('partial');
    expect(result.storedCount).toBe(2);
    expect(result.referencedSopUids).toEqual(['1.2.3.1', '1.2.3.2']);
    expect((result as unknown as { unattemptedCount?: number }).unattemptedCount).toBe(1);
    expect(result.unknownCount).toBe(2); // Chunk 2's 2 instances have unknown/ambiguous server state after HTTP 500
    expect(result.warning).toBeTruthy();
  });

  it('preserves chunk-1 confirmed receipts on cancellation or network timeout before chunk 2 completes, and deduplicates receipt SOPs', async () => {
    const controller = new AbortController();
    let call = 0;
    const fetchFn = (async () => {
      call++;
      if (call === 1) {
        controller.abort(); // user cancels right after chunk 1 succeeds
        return new Response(
          JSON.stringify({
            '00081199': {
              vr: 'SQ',
              Value: [
                { '00081155': { vr: 'UI', Value: ['1.2.3.10'] } },
                { '00081155': { vr: 'UI', Value: ['1.2.3.10'] } }, // duplicate receipt entry
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/dicom+json' } },
        );
      }
      return new Response('should not reach chunk 2', { status: 200 });
    }) as unknown as typeof fetch;

    const result = await storeInstances(
      'http://pacs.local/dicom-web',
      undefined,
      [fakeDcm(1), fakeDcm(2), fakeDcm(3)],
      {
        maxBatchCount: 2,
        retries: 0,
        signal: controller.signal,
        fetchImpl: fetchFn,
      },
    );

    expect(call).toBe(1);
    expect(result.outcome).toBe('partial');
    expect(result.storedCount).toBe(1);
    expect(result.referencedSopUids).toEqual(['1.2.3.10']);
    expect((result as unknown as { unattemptedCount?: number }).unattemptedCount).toBe(1);
    expect((result as unknown as { cancelled?: boolean }).cancelled).toBe(true);
    expect(result.warning).toMatch(/duplicate/i);
  });
});
