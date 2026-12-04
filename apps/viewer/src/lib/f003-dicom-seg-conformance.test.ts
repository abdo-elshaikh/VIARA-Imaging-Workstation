import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dicomParser from 'dicom-parser';
import { DICOM_SEG_SOP_CLASS_UID, buildDicomSegBytes } from './dicomSeg';
import type { Volume } from './volume';

function collectRawSequenceTagOrderErrors(buf: Uint8Array): string[] {
  const errs: string[] = [];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const longVRs = new Set(['OB', 'OW', 'OF', 'SQ', 'UC', 'UR', 'UT', 'UN']);

  const walk = (start: number, end: number, scope: string) => {
    let pos = start;
    let prev = -1;
    while (pos < end) {
      if (pos + 4 > end) {
        errs.push(`${scope}: truncated tag`);
        return;
      }
      const group = dv.getUint16(pos, true);
      const elem = dv.getUint16(pos + 2, true);
      pos += 4;
      const tag = (group << 16) | elem;
      if (prev !== -1 && tag <= prev) {
        errs.push(
          `${scope}: tag (${group.toString(16).padStart(4, '0')},${elem.toString(16).padStart(4, '0')}) is not > previous (${((prev >>> 16) & 0xffff).toString(16).padStart(4, '0')},${(prev & 0xffff).toString(16).padStart(4, '0')})`,
        );
      }
      prev = tag;
      const vr = String.fromCharCode(buf[pos]!, buf[pos + 1]!);
      pos += 2;
      let len: number;
      if (longVRs.has(vr)) {
        pos += 2;
        len = dv.getUint32(pos, true);
        pos += 4;
      } else {
        len = dv.getUint16(pos, true);
        pos += 2;
      }
      if (len % 2 !== 0) errs.push(`${scope}: odd value length ${len}`);
      if (vr === 'SQ') {
        let ip = pos;
        const ie = pos + len;
        let idx = 0;
        while (ip < ie) {
          const ilen = dv.getUint32(ip + 4, true);
          walk(ip + 8, ip + 8 + ilen, `${scope}/(${group.toString(16).padStart(4, '0')},${elem.toString(16).padStart(4, '0')})[${idx}]`);
          ip += 8 + ilen;
          idx++;
        }
      }
      pos += len;
    }
  };

  // Skip 128 preamble + DICM + Group 0002 length element (12 bytes at 132) + group 0002 body
  const metaLen = dv.getUint32(140, true);
  walk(132, 144 + metaLen, 'meta');
  walk(144 + metaLen, buf.length, 'root');
  return errs;
}

describe('F-003 — DICOM SEG PS3.5 tag order, IOD attributes, bit packing & oblique geometry', () => {
  it('enforces strictly ascending tags recursively across root, ReferencedSeriesSequence, SegmentSequence, and FunctionalGroups', () => {
    const vol: Volume = {
      rows: 5,
      columns: 7, // non-byte-aligned slice (35 bits per frame!)
      slices: 3,
      rowSpacing: 0.75,
      colSpacing: 1.25,
      sliceSpacing: 2.5,
      sliceThickness: 2.5,
      origin: [10, -20, 30],
      rowDirection: [0.866025, 0.5, 0],
      colDirection: [-0.5, 0.866025, 0],
      sliceNormal: [0, 0, 1],
      slicePositions: [0, 2.5, 5.0],
      sliceData: [0, 1, 2].map((s) => ({
        positionMm: s * 2.5,
        pixelData: new Float32Array(35),
      })),
      rescaleSlope: 1,
      rescaleIntercept: 0,
    };

    const mask1 = new Uint8Array(5 * 7 * 3);
    mask1[0 * 35 + 0] = 1; // slice 0 LSB bit 0
    mask1[0 * 35 + 34] = 1; // slice 0 MSB boundary bit 34
    mask1[2 * 35 + 10] = 1; // slice 2 bit 10

    const mask2 = new Uint8Array(5 * 7 * 3);
    mask2[1 * 35 + 7] = 1;
    mask2[1 * 35 + 8] = 1;

    const bytes = buildDicomSegBytes(
      vol,
      [
        { segmentNumber: 1, label: 'Lesion Alpha', mask: mask1 },
        { segmentNumber: 2, label: 'Vessel Beta', mask: mask2 },
      ],
      {
        patientName: 'Seg^Oracle',
        patientID: 'SEG-PAT-001',
        studyInstanceUID: '1.2.826.0.1.3680043.8.498.7001',
        seriesInstanceUID: '1.2.826.0.1.3680043.8.498.7001.90',
        sopInstanceUID: '1.2.826.0.1.3680043.8.498.7001.90.1',
        frameOfReferenceUID: '1.2.826.0.1.3680043.8.498.7001.88',
        referencedSeriesUID: '1.2.826.0.1.3680043.8.498.7001.1',
        sourceSopInstanceUIDs: [
          '1.2.826.0.1.3680043.8.498.7001.1.1',
          '1.2.826.0.1.3680043.8.498.7001.1.2',
          '1.2.826.0.1.3680043.8.498.7001.1.3',
        ],
        sourceSopClassUID: '1.2.840.10008.5.1.4.1.1.2',
        contentLabel: 'SEG AUDIT LABEL',
      },
    );

    expect(collectRawSequenceTagOrderErrors(bytes)).toEqual([]);

    const ds = dicomParser.parseDicom(bytes);
    expect(ds.string('x00080016')).toBe(DICOM_SEG_SOP_CLASS_UID);
    expect(ds.string('x00700080')).toMatch(/^[A-Z0-9 _]{1,16}$/);
    expect(ds.string('x00280301')).toBe('NO'); // LossyImageCompression
    // Per-frame DerivationImageSequence must reference each slice's specific source SOP UID
    const pffg = ds.elements.x52009230?.items ?? [];
    expect(pffg).toHaveLength(3);
    expect(pffg[0]?.dataSet?.elements.x00089124).toBeDefined();

    // Independent Python + pydicom + NumPy verification
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'viara-seg-test-'));
    const here = path.dirname(fileURLToPath(import.meta.url));
    const evidenceDir = path.resolve(
      here,
      '../../../../../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/evidence/seg',
    );
    fs.mkdirSync(evidenceDir, { recursive: true });
    const dcmPath = path.join(evidenceDir, 'viara_seg_oblique_7x5.dcm');
    const expPath = path.join(evidenceDir, 'viara_seg_oblique_7x5_expected.json');
    fs.writeFileSync(dcmPath, bytes);
    fs.writeFileSync(
      expPath,
      JSON.stringify({
        expectedMasks: true,
        expectedIop: [0.866025, 0.5, 0, -0.5, 0.866025, 0],
        expectedFrames: [
          {
            segmentNumber: 1,
            ipp: [10, -20, 30],
            sourceSopUID: '1.2.826.0.1.3680043.8.498.7001.1.1',
            mask: Array.from(mask1.subarray(0, 35)),
          },
          {
            segmentNumber: 1,
            ipp: [10, -20, 35],
            sourceSopUID: '1.2.826.0.1.3680043.8.498.7001.1.3',
            mask: Array.from(mask1.subarray(70, 105)),
          },
          {
            segmentNumber: 2,
            ipp: [10, -20, 32.5],
            sourceSopUID: '1.2.826.0.1.3680043.8.498.7001.1.2',
            mask: Array.from(mask2.subarray(35, 70)),
          },
        ],
      }),
    );

    const oraclePath = path.resolve(
      here,
      '../../../../../VIARA_INDEPENDENT_AUDIT/15-remediation/wave2/oracles/validate_seg.py',
    );
    const out = execFileSync('python', [oraclePath, dcmPath, expPath], { encoding: 'utf8' });
    const parsedOut = JSON.parse(out);
    expect(parsedOut.ok).toBe(true);
    expect(parsedOut.errors).toEqual([]);
  });
});
