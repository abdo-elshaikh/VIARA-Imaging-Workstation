import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDicomFrames, groupIntoStudies } from './dicom';
import { parseDicomDir, resolveDicomDirFiles } from './dicomdir';
import { canCompare } from './sync';

const SUITE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../datasets/synthetic-qualified-suite',
);

function loadLocalFile(rel: string, relPath?: string): File {
  const full = path.join(SUITE, rel);
  const buf = fs.readFileSync(full);
  const f = new File([buf], path.basename(rel), { type: 'application/dicom' });
  if (relPath) {
    Object.defineProperty(f, 'webkitRelativePath', { value: relPath });
  }
  return f;
}

describe('Qualified DICOM engine — compressed TS, enhanced MR, US cine, signed padding, DICOMDIR', () => {
  it('accepts and parses all 5 compressed transfer syntaxes without errors', async () => {
    const syntaxes = [
      ['compressed/rle-lossless.dcm', '1.2.840.10008.1.2.5'],
      ['compressed/jpeg-baseline-8bit.dcm', '1.2.840.10008.1.2.4.50'],
      ['compressed/jpeg-lossless-sv1.dcm', '1.2.840.10008.1.2.4.70'],
      ['compressed/jpegls-lossless.dcm', '1.2.840.10008.1.2.4.80'],
      ['compressed/jpeg2000-lossless.dcm', '1.2.840.10008.1.2.4.90'],
    ] as const;

    for (const [rel, expectedTs] of syntaxes) {
      const frames = await parseDicomFrames(loadLocalFile(rel));
      expect(frames).toHaveLength(1);
      expect(frames[0]!.transferSyntaxUID).toBe(expectedTs);
      expect(frames[0]!.rows).toBe(64);
      expect(frames[0]!.columns).toBe(64);
    }
  });

  it('parses signed 16-bit CT with PixelPaddingValue = -2000 accurately', async () => {
    const frames = await parseDicomFrames(loadLocalFile('signed-16bit-padding.dcm'));
    expect(frames).toHaveLength(1);
    const img = frames[0]!;
    expect(img.pixelRepresentation).toBe(1);
    expect(img.pixelPadding).toEqual({ paddingValue: -2000, rangeLimit: undefined });
  });

  it('expands Enhanced MR 4-frame file with distinct per-frame z-positions and timing', async () => {
    const frames = await parseDicomFrames(loadLocalFile('enhanced-mr-4frames.dcm'));
    expect(frames).toHaveLength(4);
    expect(frames.map((f) => f.imagePositionPatient?.[2])).toEqual([0, 2.5, 5, 7.5]);
    expect(frames.map((f) => f.perFrameMeta?.inStackPositionNumber)).toEqual([1, 2, 3, 4]);
    expect(frames[0]!.frameTimeMs).toBe(250);
    expect(frames[0]!.recommendedFps).toBe(4);
    const studies = groupIntoStudies(frames);
    expect(studies).toHaveLength(1);
    expect(studies[0]!.series[0]!.images).toHaveLength(4);
    expect(studies[0]!.series[0]!.isMultiframe).toBe(true);
  });

  it('expands US Cine 6-frame file with CineRate 10 fps and FrameTime 100 ms', async () => {
    const frames = await parseDicomFrames(loadLocalFile('us-cine-6frames.dcm'));
    expect(frames).toHaveLength(6);
    expect(frames[0]!.modality).toBe('US');
    expect(frames[0]!.recommendedFps).toBe(10);
    expect(frames[0]!.frameTimeMs).toBe(100);
    const studies = groupIntoStudies(frames);
    expect(studies[0]!.series[0]!.images).toHaveLength(6);
  });

  it('parses real DICOMDIR bundle and resolves all 3 referenced slices', async () => {
    const dirFile = loadLocalFile('dicomdir-bundle/DICOMDIR', 'dicomdir-bundle/DICOMDIR');
    const im1 = loadLocalFile('dicomdir-bundle/DICOM/IM0001', 'dicomdir-bundle/DICOM/IM0001');
    const im2 = loadLocalFile('dicomdir-bundle/DICOM/IM0002', 'dicomdir-bundle/DICOM/IM0002');
    const im3 = loadLocalFile('dicomdir-bundle/DICOM/IM0003', 'dicomdir-bundle/DICOM/IM0003');
    const bytes = new Uint8Array(await dirFile.arrayBuffer());
    const summary = parseDicomDir(bytes);
    expect(summary.images).toHaveLength(3);
    const res = resolveDicomDirFiles(summary, [dirFile, im1, im2, im3]);
    expect(res.missingFileIds).toHaveLength(0);
    expect(res.matchedFiles).toHaveLength(3);
  });

  it('enforces issuer-qualified comparison on real DICOM files (same issuer PASS, different issuer REFUSED)', async () => {
    const cur = (await parseDicomFrames(loadLocalFile('comparison-qualified/current/CUR-1.dcm')))[0]!;
    const priSame = (await parseDicomFrames(loadLocalFile('comparison-qualified/prior-same-issuer/PRI1-1.dcm')))[0]!;
    const priOther = (await parseDicomFrames(loadLocalFile('comparison-qualified/prior-other-issuer/PRI2-1.dcm')))[0]!;
    const [sCur] = groupIntoStudies([cur]);
    const [sSame] = groupIntoStudies([priSame]);
    const [sOther] = groupIntoStudies([priOther]);
    expect(canCompare(sCur, sSame)).toEqual({ ok: true });
    expect(canCompare(sCur, sOther).error).toBe('patient-authority-mismatch');
  });
});
