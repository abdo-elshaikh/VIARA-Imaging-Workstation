import { describe, expect, it } from 'vitest';
import { searchStudies } from './dicomweb';

function mockFetchReturning(entries: unknown[]): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(entries), {
      status: 200,
      headers: { 'content-type': 'application/dicom+json' },
    })) as unknown as typeof fetch;
}

describe('F-007 — QIDO-RS NumberOfStudyRelatedSeries (0020,1206) vs NumberOfStudyRelatedInstances (0020,1208)', () => {
  it('reads 157 instances from 00201208 and 3 series from 00201206 (never reports 3 instances)', async () => {
    const studies = await searchStudies(
      'http://pacs.local/dicom-web',
      undefined,
      {},
      {
        fetchImpl: mockFetchReturning([
          {
            '0020000D': { vr: 'UI', Value: ['1.2.826.0.1.3680043.8.498.9001'] },
            '00100020': { vr: 'LO', Value: ['PAT-300'] },
            '00100021': { vr: 'LO', Value: ['HOSP-QIDO'] },
            '00201206': { vr: 'IS', Value: ['3'] },
            '00201208': { vr: 'IS', Value: ['157'] },
          },
        ]),
      },
    );
    expect(studies).toHaveLength(1);
    expect(studies[0]!.numberOfInstances).toBe(157);
    expect((studies[0] as unknown as { numberOfSeries?: number }).numberOfSeries).toBe(3);
  });

  it('handles missing 00201208 without substituting 00201206 series count', async () => {
    const studies = await searchStudies(
      'http://pacs.local/dicom-web',
      undefined,
      {},
      {
        fetchImpl: mockFetchReturning([
          {
            '0020000D': { vr: 'UI', Value: ['1.2.826.0.1.3680043.8.498.9002'] },
            '00201206': { vr: 'IS', Value: ['5'] },
          },
          {
            '0020000D': { vr: 'UI', Value: ['1.2.826.0.1.3680043.8.498.9003'] },
            '00201208': { vr: 'IS', Value: ['0'] },
          },
          {
            '0020000D': { vr: 'UI', Value: ['1.2.826.0.1.3680043.8.498.9004'] },
            '00201206': { vr: 'IS', Value: ['not-a-num'] },
            '00201208': { vr: 'IS', Value: ['-4'] },
          },
          {
            '0020000D': { vr: 'UI', Value: ['1.2.826.0.1.3680043.8.498.9005'] },
            '00201206': { vr: 'IS', Value: ['12'] },
            '00201208': { vr: 'IS', Value: ['42500'] },
          },
        ]),
      },
    );
    // Missing instances must stay undefined, NEVER substituted by 00201206 (=5)
    expect(studies[0]!.numberOfInstances).toBeUndefined();
    expect((studies[0] as unknown as { numberOfSeries?: number }).numberOfSeries).toBe(5);
    // Zero instances is valid
    expect(studies[1]!.numberOfInstances).toBe(0);
    expect((studies[1] as unknown as { numberOfSeries?: number }).numberOfSeries).toBeUndefined();
    // Invalid / negative counts rejected safely as undefined
    expect(studies[2]!.numberOfInstances).toBeUndefined();
    expect((studies[2] as unknown as { numberOfSeries?: number }).numberOfSeries).toBeUndefined();
    // Large counts preserved
    expect(studies[3]!.numberOfInstances).toBe(42500);
    expect((studies[3] as unknown as { numberOfSeries?: number }).numberOfSeries).toBe(12);
  });
});
