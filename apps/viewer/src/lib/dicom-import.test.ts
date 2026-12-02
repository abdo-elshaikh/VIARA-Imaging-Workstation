/**
 * dicom-import.test.ts — remediation tests for B-02/B-03/B-06/B-07/B-13.
 *
 * checkImportBatch (dedupe + PatientID conflicts), mergeStudies
 * (replace-on-import fix) and validateDicomIntegrity (corrupt /
 * PixelData-less files) are pure functions tested here without a
 * browser; the headless remediation check drives the same paths
 * through the real UI.
 */
import { describe, expect, it } from 'vitest';
import * as crypto from 'node:crypto';
import * as dicomParser from 'dicom-parser';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

// The three Node builtins below are declared minimally in
// ./node-builtins.d.ts (no @types/node in this repo — the viewer ships
// to the browser, and adding a dependency for one test file is out of
// scope). The real-file tests read fixtures from disk under Vitest/Node.
import {
  checkImportBatch,
  computeContentHash,
  decodedPixelCountError,
  decodedPixelCountErrorForDicom,
  dedupeKey,
  groupIntoStudies,
  inflateDeflatedDicom,
  LOADER_SUPPORTED_TRANSFER_SYNTAXES,
  MAX_DECODED_PIXELS_PER_FILE,
  MAX_DECODED_PIXELS_PER_FRAME,
  MAX_IMPORT_FILE_BYTES,
  mergeStudies,
  parseDicomFile,
  photometricInvertDefault,
  validateDicomIntegrity,
  type ParsedDicom,
  type Study,
} from './dicom';
import { sliceNormal } from './geometry';
import { acquisitionTilt } from './mpr';

function mkImg(overrides: Partial<ParsedDicom> & { name: string }): ParsedDicom {
  const file = new File([], overrides.name);
  return {
    file,
    imageId: `wadouri:${overrides.name}`,
    patientID: 'VIARA-ISO-001',
    patientName: 'Test^Patient',
    studyInstanceUID: '1.2.3.4.5.100',
    seriesInstanceUID: '1.2.3.4.5.101',
    sopInstanceUID: '1.2.3.4.5.102',
    modality: 'CT',
    studyDate: '20260101',
    geometry: null,
    parseWarnings: [],
    ...overrides,
  } as ParsedDicom;
}

function studyOf(img: ParsedDicom): Study {
  return {
    studyInstanceUID: img.studyInstanceUID ?? '1.2.3.4.5.100',
    patientID: img.patientID,
    patientName: img.patientName,
    studyDate: img.studyDate,
    modalities: ['CT'],
    series: [
      {
        seriesInstanceUID: img.seriesInstanceUID ?? '1.2.3.4.5.101',
        modality: 'CT',
        images: [img],
      },
    ],
  };
}

describe('checkImportBatch — B-03 duplicate SOP detection', () => {
  it('accepts a fresh file', () => {
    const r = checkImportBatch([mkImg({ name: 'a.dcm' })], []);
    expect(r.accepted).toHaveLength(1);
    expect(r.duplicates).toHaveLength(0);
    expect(r.conflicts).toHaveLength(0);
  });

  it('skips the second copy of the same SOP UID in one batch (was: Slice 1/10)', () => {
    const a = mkImg({ name: 'a.dcm' });
    const b = mkImg({ name: 'a-copy.dcm' });
    const r = checkImportBatch([a, b], []);
    expect(r.accepted).toHaveLength(1);
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0]?.sopInstanceUID).toBe('1.2.3.4.5.102');
    expect(r.conflicts).toHaveLength(0);
  });

  it('skips a re-import of an already-loaded SOP UID (separate import)', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm' }));
    const r = checkImportBatch([mkImg({ name: 'a.dcm' })], [existing]);
    expect(r.accepted).toHaveLength(0);
    expect(r.duplicates).toHaveLength(1);
  });

  it('groupIntoStudies never doubles a stack even without the gate', () => {
    const grouped = groupIntoStudies([mkImg({ name: 'a.dcm' }), mkImg({ name: 'a-copy.dcm' })]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.series[0]?.images).toHaveLength(1);
  });
});

describe('checkImportBatch — B-13 PatientID conflicts (PID-03/PID-04)', () => {
  it('refuses the same SOP UID with a different PatientID and names both identities', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm' }));
    const conflict = mkImg({ name: 'conflict.dcm', patientID: 'VIARA-ISO-999', patientName: 'Other^Name' });
    const r = checkImportBatch([conflict], [existing]);
    expect(r.accepted).toHaveLength(0);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]?.message).toContain('VIARA-ISO-001');
    expect(r.conflicts[0]?.message).toContain('VIARA-ISO-999');
    expect(r.conflicts[0]?.message).toContain('1.2.3.4.5.102');
  });

  it('refuses a new series under the same Study UID with a different PatientID', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm' }));
    const conflict = mkImg({
      name: 'conflict-series.dcm',
      seriesInstanceUID: '1.2.3.4.5.999',
      sopInstanceUID: '1.2.3.4.5.998',
      patientID: 'VIARA-ISO-999',
    });
    const r = checkImportBatch([conflict], [existing]);
    expect(r.accepted).toHaveLength(0);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]?.message).toContain('1.2.3.4.5.100');
    expect(r.conflicts[0]?.message).toContain('VIARA-ISO-999');
  });

  it('refuses a SOP UID filed under a different Study UID', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm' }));
    const conflict = mkImg({ name: 'other-study.dcm', studyInstanceUID: '1.2.3.4.5.200' });
    const r = checkImportBatch([conflict], [existing]);
    expect(r.accepted).toHaveLength(0);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]?.message).toContain('two studies');
  });

  it('a file with no PatientID does not conflict with a known one', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm' }));
    const r = checkImportBatch([mkImg({ name: 'nopid.dcm', patientID: undefined })], [existing]);
    expect(r.conflicts).toHaveLength(0);
    expect(r.duplicates).toHaveLength(1); // same SOP UID, same (unknown) identity
  });
});

describe('checkImportBatch — ADV-01 series-modality incoherence', () => {
  it('warns when one Series UID carries CT and MR in the same batch, naming both', () => {
    const ct = mkImg({ name: 'ct.dcm' });
    const mr = mkImg({ name: 'mr.dcm', sopInstanceUID: '1.2.3.4.5.103', modality: 'MR' });
    const r = checkImportBatch([ct, mr], []);
    // Warn, do not refuse: the files are intact and the merge is the
    // established grouping behaviour — the warning is the fix.
    expect(r.accepted).toHaveLength(2);
    expect(r.conflicts).toHaveLength(0);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.modalities).toEqual(['CT', 'MR']);
    expect(r.warnings[0]?.seriesInstanceUID).toBe('1.2.3.4.5.101');
    expect(r.warnings[0]?.message).toContain('CT');
    expect(r.warnings[0]?.message).toContain('MR');
  });

  it('warns on a cross-import mix (MR file into an existing CT series)', () => {
    const existing = studyOf(mkImg({ name: 'ct.dcm' }));
    const mr = mkImg({ name: 'mr.dcm', sopInstanceUID: '1.2.3.4.5.103', modality: 'MR' });
    const r = checkImportBatch([mr], [existing]);
    expect(r.accepted).toHaveLength(1);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]?.modalities).toEqual(['CT', 'MR']);
  });

  it('no warning for a single-modality series, or for the same modality on different series', () => {
    const a = mkImg({ name: 'a.dcm' });
    const b = mkImg({
      name: 'b.dcm',
      seriesInstanceUID: '1.2.3.4.5.201',
      sopInstanceUID: '1.2.3.4.5.203',
      modality: 'CT',
    });
    const r = checkImportBatch([a, b], []);
    expect(r.accepted).toHaveLength(2);
    expect(r.warnings).toHaveLength(0);
  });

  it('no warning when one file has no Modality tag', () => {
    const ct = mkImg({ name: 'ct.dcm' });
    const unknown = mkImg({ name: 'nomod.dcm', sopInstanceUID: '1.2.3.4.5.103', modality: undefined });
    const r = checkImportBatch([ct, unknown], []);
    expect(r.accepted).toHaveLength(2);
    expect(r.warnings).toHaveLength(0);
  });
});

describe('mergeStudies — B-02 replace-on-import fix', () => {
  it('preserves prior studies and merges a new study in', () => {
    const first = studyOf(mkImg({ name: 'a.dcm' }));
    const secondImg = mkImg({
      name: 'b.dcm',
      studyInstanceUID: '1.2.3.4.5.200',
      seriesInstanceUID: '1.2.3.4.5.201',
      sopInstanceUID: '1.2.3.4.5.202',
      patientID: 'VIARA-ISO-002',
    });
    const merged = mergeStudies([first], [studyOf(secondImg)]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.studyInstanceUID).toBe('1.2.3.4.5.100');
    expect(merged[1]?.studyInstanceUID).toBe('1.2.3.4.5.200');
  });

  it('merges a new series into an existing study without duplicating images', () => {
    const first = studyOf(mkImg({ name: 'a.dcm' }));
    const extra = mkImg({
      name: 'a2.dcm',
      seriesInstanceUID: '1.2.3.4.5.103',
      sopInstanceUID: '1.2.3.4.5.104',
    });
    const merged = mergeStudies([first], [studyOf(extra)]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.series).toHaveLength(2);
    // Merging the same image again must not double the series.
    const again = mergeStudies(merged, [studyOf(mkImg({ name: 'a.dcm' }))]);
    expect(again[0]?.series[0]?.images).toHaveLength(1);
  });

  it('does not mutate its inputs', () => {
    const first = studyOf(mkImg({ name: 'a.dcm' }));
    const second = studyOf(
      mkImg({ name: 'b.dcm', studyInstanceUID: '1.2.3.4.5.200', seriesInstanceUID: '1.2.3.4.5.201', sopInstanceUID: '1.2.3.4.5.202' }),
    );
    mergeStudies([first], [second]);
    expect(first.series).toHaveLength(1);
    expect(second.series).toHaveLength(1);
  });
});

describe('validateDicomIntegrity — B-06/B-07 corrupt and empty files', () => {
  function fakeDataSet(pixel: {
    offset: number;
    length: number;
  } | null, rows = 64, cols = 64): Parameters<typeof validateDicomIntegrity>[1] {
    return {
      elements: pixel ? { x7fe00010: { dataOffset: pixel.offset, length: pixel.length } } : {},
      string: (tag: string) => (tag === 'x00020010' ? '1.2.840.10008.1.2' : undefined),
      uint16: (tag: string) =>
        tag === 'x00280010' ? rows : tag === 'x00280011' ? cols : tag === 'x00280100' ? 16 : tag === 'x00280002' ? 1 : undefined,
      intString: () => undefined,
    } as unknown as Parameters<typeof validateDicomIntegrity>[1];
  }

  it('accepts a complete uncompressed file', () => {
    const bytes = new Uint8Array(20000);
    expect(() =>
      validateDicomIntegrity(bytes, fakeDataSet({ offset: 1000, length: 8192 }), 'ok.dcm'),
    ).not.toThrow();
  });

  it('refuses a file with no PixelData element', () => {
    const bytes = new Uint8Array(1000);
    expect(() => validateDicomIntegrity(bytes, fakeDataSet(null), 'nopix.dcm')).toThrow(
      /No PixelData/,
    );
  });

  it('refuses a zero-length PixelData element', () => {
    const bytes = new Uint8Array(1000);
    expect(() =>
      validateDicomIntegrity(bytes, fakeDataSet({ offset: 100, length: 0 }), 'empty.dcm'),
    ).toThrow(/empty/);
  });

  it('refuses PixelData that runs past the end of the file (truncated)', () => {
    const bytes = new Uint8Array(2000);
    expect(() =>
      validateDicomIntegrity(bytes, fakeDataSet({ offset: 1000, length: 8192 }), 'trunc.dcm'),
    ).toThrow(/truncated/);
  });

  it('refuses PixelData shorter than the header-promised payload', () => {
    // 64x64x1x2 = 8192 bytes promised; only 4096 present, inside the file.
    const bytes = new Uint8Array(10000);
    expect(() =>
      validateDicomIntegrity(bytes, fakeDataSet({ offset: 1000, length: 4096 }), 'short.dcm'),
    ).toThrow(/truncated/);
  });

  it('does not length-check encapsulated (undefined-length) PixelData', () => {
    const bytes = new Uint8Array(2000);
    expect(() =>
      validateDicomIntegrity(bytes, fakeDataSet({ offset: 100, length: 0xffffffff }), 'comp.dcm'),
    ).not.toThrow();
  });
});

describe('parseDicomFile — real-file regression (B-03/B-06/B-07/DIC-03)', () => {
  // Real DICOM bytes on disk, not fake DataSets: these tests drive the
  // exact import path App.tsx uses (parseDicomFile -> checkImportBatch
  // -> groupIntoStudies -> mergeStudies) end to end in-process.
  const datasetsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../datasets',
  );
  const readFile = (rel: string): File => {
    const buf = fs.readFileSync(path.join(datasetsDir, rel));
    return new File([buf], path.basename(rel), { type: 'application/dicom' });
  };
  const parseAll = async (rels: string[]): Promise<ParsedDicom[]> => {
    const out: ParsedDicom[] = [];
    for (const rel of rels) out.push(await parseDicomFile(readFile(rel)));
    return out;
  };
  const PHANTOM = [1, 2, 3, 4, 5].map((n) => `synthetic-ct-phantom/IM-000${n}.dcm`);

  it('B-03: importing the 5-file phantom twice yields 5 slices, not 10', async () => {
    const first = await parseAll(PHANTOM);
    expect(first).toHaveLength(5);
    const grouped = groupIntoStudies(first);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.series[0]?.images).toHaveLength(5);
    // Second import of the same files, against the already-loaded studies.
    const second = await parseAll(PHANTOM);
    const gate = checkImportBatch(second, grouped);
    expect(gate.accepted).toHaveLength(0);
    expect(gate.duplicates).toHaveLength(5);
    expect(gate.conflicts).toHaveLength(0);
    // Even if the gate were bypassed, grouping + merging must not double.
    const regrouped = groupIntoStudies([...first, ...second]);
    expect(regrouped[0]?.series[0]?.images).toHaveLength(5);
    const merged = mergeStudies(grouped, groupIntoStudies(second));
    expect(merged[0]?.series[0]?.images).toHaveLength(5);
  });

  it('B-03: the real phantom files carry no spurious geometry warnings', async () => {
    const parsed = await parseAll(PHANTOM);
    for (const img of parsed) {
      expect(img.parseWarnings.join(' ')).not.toMatch(/Image Position|Image Orientation|PixelSpacing/);
    }
  });

  it('B-06: truncated fixture is refused with an explicit error (auditor DIC-01)', async () => {
    // The auditor's case: first 50% of VOL-0013, cut mid-PixelData.
    // Before the fix this threw an uncaught RangeError at decode time
    // and was listed as "Slice 1 / 1". It must now reject here, in
    // parseDicomFile, so it can never enter App state as a study.
    await expect(parseDicomFile(readFile('adversarial/ADV-truncated.dcm'))).rejects.toThrow(
      /truncated/,
    );
  });

  it('B-07: no-PixelData fixture is refused with an explicit error (auditor DIC-02)', async () => {
    await expect(parseDicomFile(readFile('adversarial/ADV-no-pixeldata.dcm'))).rejects.toThrow(
      /No PixelData/,
    );
  });

  it('DIC-03: missing IPP imports with a visible warning, measurements pixels-only', async () => {
    const img = await parseDicomFile(readFile('adversarial/ADV-no-ipp.dcm'));
    expect(img.parseWarnings.join(' ')).toMatch(/Image Position \(Patient\).*missing/);
    expect(img.geometry).toBeNull();
    expect(img.imagePositionPatient).toBeUndefined();
  });

  it('DIC-03: zero PixelSpacing imports with a visible warning, measurements pixels-only', async () => {
    const img = await parseDicomFile(readFile('adversarial/ADV-zero-spacing.dcm'));
    expect(img.parseWarnings.join(' ')).toMatch(/PixelSpacing.*zero or invalid \(0, 0\)/);
  });

  it('AUD-09: multiframe file exposes numberOfFrames and warns that only frame 1 is shown', async () => {
    const img = await parseDicomFile(readFile('synthetic-multiframe/MF-0001.dcm'));
    expect(img.numberOfFrames).toBe(3);
    expect(img.parseWarnings.join(' ')).toMatch(
      /Multiframe file \(3 frames\) — only frame 1 is displayed/,
    );
  });
});

describe('Wave 1 — A5-01 unsupported transfer syntax refused at import', () => {
  const datasetsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../datasets',
  );
  const readFile = (rel: string): File => {
    const buf = fs.readFileSync(path.join(datasetsDir, rel));
    return new File([buf], path.basename(rel), { type: 'application/dicom' });
  };

  it('refuses the unknown-TS fixture naming the syntax (never a silent black viewport)', async () => {
    await expect(
      parseDicomFile(readFile('synthetic-compressed/UNKNOWN-TS-0001.dcm')),
    ).rejects.toThrow(/1\.2\.840\.10008\.1\.2\.4\.99/);
  });

  it('the loader-supported set covers JPEG Lossless 4.57 but not 4.99', () => {
    expect(LOADER_SUPPORTED_TRANSFER_SYNTAXES.has('1.2.840.10008.1.2.4.57')).toBe(true);
    expect(LOADER_SUPPORTED_TRANSFER_SYNTAXES.has('1.2.840.10008.1.2.1')).toBe(true);
    expect(LOADER_SUPPORTED_TRANSFER_SYNTAXES.has('1.2.840.10008.1.2.5')).toBe(true);
    expect(LOADER_SUPPORTED_TRANSFER_SYNTAXES.has('1.2.840.10008.1.2.4.99')).toBe(false);
  });
});

describe('Wave 1 — A2-01 decoded pixel-count validation', () => {
  it('accepts an exact pixel count', () => {
    expect(decodedPixelCountError(64, 64, 1, 4096)).toBeNull();
    expect(decodedPixelCountError(64, 64, 3, 12288)).toBeNull();
  });

  it('refuses the JPEG Lossless 4.57 case: 3x the pixels for a 1-sample image', () => {
    const err = decodedPixelCountError(64, 64, 1, 12288);
    expect(err).toMatch(/12288/);
    expect(err).toMatch(/4096/);
    expect(err).toMatch(/decoder/);
  });

  it('refuses missing dimensions / missing pixel data', () => {
    expect(decodedPixelCountError(undefined, 64, 1, 4096)).toMatch(/dimensions/);
    expect(decodedPixelCountError(64, 64, 1, undefined)).toMatch(/no pixel data/);
    expect(decodedPixelCountError(0, 64, 1, 0)).toMatch(/dimensions/);
  });
});

describe('Phase 3 — RB-B-05 header-aware decoded pixel-count validation', () => {
  it('refuses the REAL mismatch case: loader reports 3 components for an SPP=1 MONOCHROME2 file', () => {
    // RB-B-05: SOF3 declares 3 components vs DICOM SamplesPerPixel=1;
    // the loader returns ok=true with 12,288 zero bytes (64x64x3) and the
    // old check passed it because it trusted the loader's own count.
    // The header-aware check must refuse it loudly. The message reports
    // the component count the DECODED DATA implies (12288/4096 = 3):
    // in the app the loader's numberOfComponents field says 1 while
    // the data carries 3 components' worth of values, so both call
    // shapes must produce the same explicit message.
    for (const reportedComponents of [3, 1]) {
      const err = decodedPixelCountErrorForDicom(64, 64, 1, 'MONOCHROME2', reportedComponents, 12288);
      expect(err).toMatch(/SamplesPerPixel=1/);
      expect(err).toMatch(/3 component/);
      expect(err).toMatch(/12288/);
      expect(err).toMatch(/4096/);
      expect(err).toMatch(/not displayed/);
    }
  });

  it('accepts exact counts incl. the legitimate multi-component cases', () => {
    expect(decodedPixelCountErrorForDicom(64, 64, 1, 'MONOCHROME2', 1, 4096)).toBeNull();
    expect(decodedPixelCountErrorForDicom(64, 64, 3, 'RGB', 3, 12288)).toBeNull();
    // RGB with an alpha channel the loader kept (RGBA).
    expect(decodedPixelCountErrorForDicom(64, 64, 3, 'RGB', 4, 16384)).toBeNull();
    // PALETTE COLOR: SPP=1 in the header, but the loader expands the
    // palette to RGB/RGBA — both are legitimate.
    expect(decodedPixelCountErrorForDicom(64, 64, 1, 'PALETTE COLOR', 3, 12288)).toBeNull();
    expect(decodedPixelCountErrorForDicom(64, 64, 1, 'PALETTE COLOR', 4, 16384)).toBeNull();
  });

  it('refuses wrong lengths even when the component count itself is legitimate', () => {
    expect(decodedPixelCountErrorForDicom(64, 64, 3, 'RGB', 3, 4096)).toMatch(/4096/);
    expect(decodedPixelCountErrorForDicom(64, 64, 1, 'PALETTE COLOR', 3, 4096)).toMatch(/4096/);
    expect(decodedPixelCountErrorForDicom(64, 64, 1, 'MONOCHROME2', 1, 12288)).toMatch(/12288/);
  });

  it('falls back to the loader component count when the header SPP is unknown', () => {
    expect(decodedPixelCountErrorForDicom(64, 64, undefined, undefined, 3, 12288)).toBeNull();
    expect(decodedPixelCountErrorForDicom(64, 64, undefined, undefined, 3, 4096)).toMatch(/4096/);
  });

  it('refuses missing dimensions / missing pixel data', () => {
    expect(decodedPixelCountErrorForDicom(undefined, 64, 1, 'MONOCHROME2', 1, 4096)).toMatch(/dimensions/);
    expect(decodedPixelCountErrorForDicom(64, 64, 1, 'MONOCHROME2', 1, undefined)).toMatch(/no pixel data/);
  });
});

describe('Wave 1 — A2-02 MONOCHROME1 polarity default', () => {
  it('MONOCHROME1 inverts, MONOCHROME2 and unknown do not', () => {
    expect(photometricInvertDefault('MONOCHROME1')).toBe(true);
    expect(photometricInvertDefault('MONOCHROME2')).toBe(false);
    expect(photometricInvertDefault(undefined)).toBe(false);
    expect(photometricInvertDefault('RGB')).toBe(false);
  });
});

describe('Wave 1 — A2-06 IssuerOfPatientID is part of the identity', () => {
  it('refuses the same PatientID under different issuers, naming BOTH issuers', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm', issuerOfPatientID: 'HOSPITAL-A' }));
    const conflict = mkImg({
      name: 'b.dcm',
      seriesInstanceUID: '1.2.3.4.5.999',
      sopInstanceUID: '1.2.3.4.5.998',
      issuerOfPatientID: 'HOSPITAL-B',
    });
    const r = checkImportBatch([conflict], [existing]);
    expect(r.accepted).toHaveLength(0);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]?.message).toContain('HOSPITAL-A');
    expect(r.conflicts[0]?.message).toContain('HOSPITAL-B');
    expect(r.conflicts[0]?.message).toContain('VIARA-ISO-001');
  });

  it('a missing issuer on either side is not a conflict (missing data is not conflicting data)', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm', issuerOfPatientID: 'HOSPITAL-A' }));
    const ok = mkImg({
      name: 'b.dcm',
      seriesInstanceUID: '1.2.3.4.5.999',
      sopInstanceUID: '1.2.3.4.5.998',
      issuerOfPatientID: undefined,
    });
    const r = checkImportBatch([ok], [existing]);
    expect(r.conflicts).toHaveLength(0);
    expect(r.accepted).toHaveLength(1);
  });

  it('the same PatientID + same issuer is no conflict', () => {
    const existing = studyOf(mkImg({ name: 'a.dcm', issuerOfPatientID: 'HOSPITAL-A' }));
    const ok = mkImg({
      name: 'b.dcm',
      seriesInstanceUID: '1.2.3.4.5.999',
      sopInstanceUID: '1.2.3.4.5.998',
      issuerOfPatientID: 'HOSPITAL-A',
    });
    const r = checkImportBatch([ok], [existing]);
    expect(r.conflicts).toHaveLength(0);
    expect(r.accepted).toHaveLength(1);
  });
});

describe('Wave 1 — A2-08 SOP-less files dedupe by content hash', () => {
  it('computeContentHash is stable for identical bytes and differs for different bytes', async () => {
    const a = new Uint8Array([1, 2, 3, 4, 5]);
    const b = new Uint8Array([1, 2, 3, 4, 5]);
    const c = new Uint8Array([1, 2, 3, 4, 6]);
    expect(await computeContentHash(a)).toBe(await computeContentHash(b));
    expect(await computeContentHash(a)).not.toBe(await computeContentHash(c));
    expect(await computeContentHash(a)).toMatch(/^(sha256|fnv1a64):/);
  });

  it('dedupeKey prefers the SOP UID and falls back to the content hash', () => {
    expect(dedupeKey(mkImg({ name: 'a.dcm' }))).toBe('sop:1.2.3.4.5.102');
    const noSop = mkImg({ name: 'nosop.dcm', sopInstanceUID: undefined, contentHash: 'sha256:abc' });
    expect(dedupeKey(noSop)).toBe('content:sha256:abc');
    expect(dedupeKey(mkImg({ name: 'neither.dcm', sopInstanceUID: undefined }))).toBeNull();
  });

  it('a SOP-less re-import is recognised as a duplicate (no stack doubling)', () => {
    const first = mkImg({ name: 'nosop.dcm', sopInstanceUID: undefined, contentHash: 'sha256:abc' });
    const existing = studyOf(first);
    const again = mkImg({ name: 'nosop-copy.dcm', sopInstanceUID: undefined, contentHash: 'sha256:abc' });
    const r = checkImportBatch([again], [existing]);
    expect(r.accepted).toHaveLength(0);
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0]?.sopInstanceUID).toContain('sha256:abc');
    // Even if the gate were bypassed, grouping must not double.
    const regrouped = groupIntoStudies([first, again]);
    expect(regrouped[0]?.series[0]?.images).toHaveLength(1);
    const merged = mergeStudies([existing], groupIntoStudies([again]));
    expect(merged[0]?.series[0]?.images).toHaveLength(1);
  });

  it('two DIFFERENT SOP-less files (different hashes) are both accepted', () => {
    const a = mkImg({ name: 'a.dcm', sopInstanceUID: undefined, contentHash: 'sha256:aaa' });
    const b = mkImg({ name: 'b.dcm', sopInstanceUID: undefined, contentHash: 'sha256:bbb' });
    const r = checkImportBatch([a, b], []);
    expect(r.accepted).toHaveLength(2);
    expect(r.duplicates).toHaveLength(0);
  });
});

describe('Wave 1 — A6-02 import size and pixel caps', () => {
  it('the per-file cap is 1 GiB and the per-frame pixel cap is 64M', () => {
    expect(MAX_IMPORT_FILE_BYTES).toBe(1024 * 1024 * 1024);
    expect(MAX_DECODED_PIXELS_PER_FRAME).toBe(64 * 1024 * 1024);
    expect(MAX_DECODED_PIXELS_PER_FILE).toBe(256 * 1024 * 1024);
  });

  it('refuses a file over the 1 GiB per-file cap BEFORE reading its bytes', async () => {
    // A File-like object whose size exceeds the cap but whose bytes
    // are never read: if the cap check ran after arrayBuffer(), this
    // test would throw a different error (arrayBuffer is a trap).
    const huge = {
      name: 'huge.dcm',
      size: 2 * 1024 * 1024 * 1024,
      arrayBuffer: () => {
        throw new Error('arrayBuffer must not be called for an over-cap file');
      },
    } as unknown as File;
    await expect(parseDicomFile(huge)).rejects.toThrow(/1 GiB/);
  });

  it('refuses absurd declared geometry pre-decode (65535x65535 = 4.29 Gpx)', () => {
    const dataSet = {
      elements: { x7fe00010: { dataOffset: 100, length: 0xffffffff } },
      string: (tag: string) =>
        tag === 'x00020010' ? '1.2.840.10008.1.2.4.50' : undefined,
      uint16: (tag: string) =>
        tag === 'x00280010' ? 65535 : tag === 'x00280011' ? 65535 : undefined,
      intString: () => undefined,
    } as unknown as Parameters<typeof validateDicomIntegrity>[1];
    const bytes = new Uint8Array(2000);
    expect(() => validateDicomIntegrity(bytes, dataSet, 'absurd.dcm')).toThrow(/pixel/);
  });

  it('accepts a normal declared geometry', () => {
    const dataSet = {
      elements: { x7fe00010: { dataOffset: 100, length: 0xffffffff } },
      string: (tag: string) =>
        tag === 'x00020010' ? '1.2.840.10008.1.2.4.50' : undefined,
      uint16: (tag: string) =>
        tag === 'x00280010' ? 512 : tag === 'x00280011' ? 512 : undefined,
      intString: () => undefined,
    } as unknown as Parameters<typeof validateDicomIntegrity>[1];
    const bytes = new Uint8Array(2000);
    expect(() => validateDicomIntegrity(bytes, dataSet, 'normal.dcm')).not.toThrow();
  });
});

describe('parseDicomFile — Wave 2 real-file regression (A2-03 / A2-04 / A2-05 / A3-12)', () => {
  // Fixtures generated by datasets/generate_wave2_fixtures.py and
  // datasets/generate_tilted_phantom.py; ground truth in
  // datasets/ground-truth.json under "wave2" and "tilted".
  const datasetsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../datasets',
  );
  const readFile = (rel: string): File => {
    const buf = fs.readFileSync(path.join(datasetsDir, rel));
    return new File([buf], path.basename(rel), { type: 'application/dicom' });
  };

describe('Phase 3 — D-03 Deflated accepted via in-app inflate', () => {
  const readBytes = (rel: string): Uint8Array =>
    new Uint8Array(fs.readFileSync(path.join(datasetsDir, rel)));

  function pixelDataOf(parsed: dicomParser.DataSet, bytes: Uint8Array): Uint8Array {
    const el = parsed.elements.x7fe00010!;
    return bytes.subarray(el.dataOffset, el.dataOffset + el.length);
  }

  it('inflateDeflatedDicom rebuilds an Explicit VR LE file with byte-exact pixels (RB-B ground truth)', () => {
    for (const [rel, expectedMd5] of [
      ['phase3-fixtures/ts-deflated-16.dcm', '274bf3dd602cf75867cddedffe12e938'],
      ['synthetic-wave2/W2-DEFLATED.dcm', 'f8998f4e47ae9540b398eecd0f6ee739'],
    ] as const) {
      const rebuilt = inflateDeflatedDicom(readBytes(rel));
      const parsed = dicomParser.parseDicom(rebuilt);
      expect(parsed.string('x00020010')).toBe('1.2.840.10008.1.2.1');
      const px = pixelDataOf(parsed, rebuilt);
      expect(px.length).toBe(64 * 64 * 2);
      expect(crypto.createHash('md5').update(px).digest('hex')).toBe(expectedMd5);
    }
  });

  it('inflateDeflatedDicom centre pixel matches the pydicom ground truth', () => {
    const rebuilt = inflateDeflatedDicom(readBytes('phase3-fixtures/ts-deflated-16.dcm'));
    const parsed = dicomParser.parseDicom(rebuilt);
    const px = pixelDataOf(parsed, rebuilt);
    const view = new DataView(px.buffer, px.byteOffset, px.byteLength);
    expect(view.getInt16((32 * 64 + 32) * 2, true)).toBe(1080);
    const rebuilt2 = inflateDeflatedDicom(readBytes('synthetic-wave2/W2-DEFLATED.dcm'));
    const parsed2 = dicomParser.parseDicom(rebuilt2);
    const px2 = pixelDataOf(parsed2, rebuilt2);
    const view2 = new DataView(px2.buffer, px2.byteOffset, px2.byteLength);
    expect(view2.getInt16((32 * 64 + 32) * 2, true)).toBe(3000);
  });

  it('inflateDeflatedDicom refuses non-Deflated input and corrupt deflated data with accurate messages', () => {
    expect(() => inflateDeflatedDicom(readBytes('phase3-fixtures/lut-voi-identity.dcm'))).toThrow(
      /not Deflated/i,
    );
    const truncated = readBytes('phase3-fixtures/ts-deflated-16.dcm').slice(0, 2000);
    expect(() => inflateDeflatedDicom(truncated)).toThrow(/could not be inflated/i);
  });

  it('parseDicomFile imports a Deflated file and warns that it was inflated in-app', async () => {
    const img = await parseDicomFile(readFile('phase3-fixtures/ts-deflated-16.dcm'));
    expect(img.rows).toBe(64);
    expect(img.columns).toBe(64);
    expect(img.transferSyntaxUID).toBe('1.2.840.10008.1.2.1');
    expect(img.parseWarnings.join(' ')).toMatch(/Deflated.*inflated/i);
    const img2 = await parseDicomFile(readFile('synthetic-wave2/W2-DEFLATED.dcm'));
    expect(img2.transferSyntaxUID).toBe('1.2.840.10008.1.2.1');
    expect(img2.parseWarnings.join(' ')).toMatch(/Deflated.*inflated/i);
  });

  it('parseDicomFile refuses a corrupt Deflated file with an accurate message', async () => {
    const buf = fs.readFileSync(path.join(datasetsDir, 'phase3-fixtures/ts-deflated-16.dcm'));
    const bad = new File([buf.slice(0, 2000)], 'ts-deflated-16-truncated.dcm', {
      type: 'application/dicom',
    });
    await expect(parseDicomFile(bad)).rejects.toThrow(/Deflated.*could not be inflated/i);
  });
});

  it('A2-04: identity LUTs earn no warning; presence flags are set; no RWVM', async () => {
    const img = await parseDicomFile(readFile('synthetic-wave2/W2-LUTS-IDENTITY.dcm'));
    expect(img.modalityLutPresent).toBe(true);
    expect(img.voiLutPresent).toBe(true);
    expect(img.rwvmPresent).toBe(false);
    expect(img.parseWarnings.join(' ')).not.toMatch(/LUT|Real World/i);
  });

  it('A2-04: non-identity LUTs and RWVM are warned about explicitly, naming each sequence', async () => {
    const img = await parseDicomFile(readFile('synthetic-wave2/W2-LUTS-NONIDENTITY.dcm'));
    expect(img.modalityLutPresent).toBe(true);
    expect(img.voiLutPresent).toBe(true);
    expect(img.rwvmPresent).toBe(true);
    // D-01: the fixture now carries a REAL RWVM at the correct tag
    // (0040,9096) — slope 1.0 / intercept 0.0, label HU — written by the
    // fixed generator, not by the app under test.
    expect(img.rwvmInfo?.present).toBe(true);
    expect(img.rwvmInfo?.valid).toBe(true);
    expect(img.rwvmInfo?.slope).toBe(1.0);
    expect(img.rwvmInfo?.intercept).toBe(0.0);
    expect(img.rwvmInfo?.label).toBe('HU');
    expect(img.rwvmInfo?.firstMapped).toBe(0);
    expect(img.rwvmInfo?.lastMapped).toBe(65535);
    const joined = img.parseWarnings.join(' ');
    expect(joined).toMatch(/Modality LUT Sequence \(0028,3000\)/);
    expect(joined).toMatch(/VOI LUT Sequence \(0028,3010\)/);
    expect(joined).toMatch(/Real World Value Mapping Sequence \(0040,9096\)/);
  });

  it('A2-05: enhanced CT geometry is read from functional groups, not top level', async () => {
    const img = await parseDicomFile(readFile('synthetic-wave2/W2-ENHANCED-FG.dcm'));
    expect(img.sopClassUID).toBe('1.2.840.10008.5.1.4.1.1.2.1');
    expect(img.numberOfFrames).toBe(2);
    expect(img.geometry).not.toBeNull();
    expect(img.geometrySource).toBe('functional-groups');
    expect(img.geometry?.pixelSpacing).toEqual([1, 1]);
    expect(img.geometry?.imagePositionPatient).toEqual([-32, -32, -1]);
    expect(img.geometry?.imageOrientationPatient).toEqual([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    // No generic missing-geometry warning and no functional-groups
    // warning: the geometry WAS read.
    expect(img.parseWarnings.join(' ')).not.toMatch(
      /Image Position|Image Orientation|PixelSpacing|functional group/i,
    );
  });

  it('A2-05: an enhanced object with unusable functional-group geometry warns naming the functional groups', async () => {
    const img = await parseDicomFile(readFile('synthetic-wave2/W2-ENHANCED-FG-NOGEOM.dcm'));
    expect(img.sopClassUID).toBe('1.2.840.10008.5.1.4.1.1.2.1');
    expect(img.geometry).toBeNull();
    expect(img.parseWarnings.join(' ')).toMatch(/functional group/i);
  });

  it('A3-12: the tilted phantom parses calibrated and its slice normal is 20.0 degrees from axial', async () => {
    const rels = Array.from(
      { length: 24 },
      (_, i) => `synthetic-tilted/TILT-${String(i + 1).padStart(4, '0')}.dcm`,
    );
    for (const rel of rels) {
      const img = await parseDicomFile(readFile(rel));
      expect(img.geometry).not.toBeNull();
      const normal = sliceNormal(img.geometry!);
      const tilt = acquisitionTilt(normal);
      expect(tilt.tilted).toBe(true);
      expect(tilt.nearestPlane).toBe('axial');
      expect(tilt.degrees).toBeCloseTo(20.0, 1);
    }
  });
});
