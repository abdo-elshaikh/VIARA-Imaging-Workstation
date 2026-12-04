import { describe, expect, it } from 'vitest';
import { checkImportBatch, parseDicomFrames, type ParsedDicom } from './dicom';
import { searchStudies, type DicomWebStudy } from './dicomweb';
import type { LaunchRequest } from './launch';
import { verifyQidoWadoIdentity } from './qidoWadoIdentity';

function buildDicomBytes({
  studyUID,
  seriesUID,
  sopUID,
  patientID,
  issuer,
  universalID,
  universalIDType,
}: {
  studyUID: string;
  seriesUID: string;
  sopUID: string;
  patientID?: string;
  issuer?: string;
  universalID?: string;
  universalIDType?: string;
}): Uint8Array {
  const enc = new TextEncoder();
  const els: { tag: number; vr: string; data: Uint8Array }[] = [];
  const padBytes = (raw: Uint8Array, vr: string): Uint8Array => {
    if (raw.length % 2 === 0) return raw;
    const out = new Uint8Array(raw.length + 1);
    out.set(raw);
    out[raw.length] = vr === 'UI' ? 0 : 0x20;
    return out;
  };
  const strEl = (group: number, elem: number, vr: string, val: string) => {
    els.push({ tag: (group << 16) | elem, vr, data: padBytes(enc.encode(val), vr) });
  };
  const u16El = (group: number, elem: number, val: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, val, true);
    els.push({ tag: (group << 16) | elem, vr: 'US', data: b });
  };
  const encodeExplicit = (list: { tag: number; vr: string; data: Uint8Array }[]): Uint8Array => {
    const sorted = [...list].sort((a, b) => a.tag - b.tag);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (const e of sorted) {
      const longVr = e.vr === 'OW' || e.vr === 'OB' || e.vr === 'SQ' || e.vr === 'UN' || e.vr === 'UT';
      const hdr = longVr ? 12 : 8;
      const buf = new Uint8Array(hdr + e.data.length);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, (e.tag >>> 16) & 0xffff, true);
      dv.setUint16(2, e.tag & 0xffff, true);
      buf[4] = e.vr.charCodeAt(0);
      buf[5] = e.vr.charCodeAt(1);
      if (longVr) {
        dv.setUint16(6, 0, true);
        dv.setUint32(8, e.data.length, true);
      } else {
        dv.setUint16(6, e.data.length, true);
      }
      buf.set(e.data, hdr);
      chunks.push(buf);
      total += buf.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  };

  strEl(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.2');
  strEl(0x0008, 0x0018, 'UI', sopUID);
  strEl(0x0008, 0x0060, 'CS', 'CT');
  strEl(0x0010, 0x0010, 'PN', 'Qido^Wado');
  if (patientID !== undefined) strEl(0x0010, 0x0020, 'LO', patientID);
  if (issuer !== undefined) strEl(0x0010, 0x0021, 'LO', issuer);
  if (universalID !== undefined || universalIDType !== undefined) {
    const qEls: { tag: number; vr: string; data: Uint8Array }[] = [];
    if (universalID) qEls.push({ tag: 0x00400032, vr: 'UT', data: padBytes(enc.encode(universalID), 'UT') });
    if (universalIDType) qEls.push({ tag: 0x00400033, vr: 'CS', data: padBytes(enc.encode(universalIDType), 'CS') });
    const itemBody = encodeExplicit(qEls);
    const item = new Uint8Array(8 + itemBody.length);
    const idv = new DataView(item.buffer);
    idv.setUint16(0, 0xfffe, true);
    idv.setUint16(2, 0xe000, true);
    idv.setUint32(4, itemBody.length, true);
    item.set(itemBody, 8);
    els.push({ tag: 0x00100024, vr: 'SQ', data: item });
  }
  strEl(0x0020, 0x000d, 'UI', studyUID);
  strEl(0x0020, 0x000e, 'UI', seriesUID);
  u16El(0x0028, 0x0002, 1);
  strEl(0x0028, 0x0004, 'CS', 'MONOCHROME2');
  u16El(0x0028, 0x0010, 4);
  u16El(0x0028, 0x0011, 4);
  u16El(0x0028, 0x0100, 16);
  u16El(0x0028, 0x0101, 16);
  u16El(0x0028, 0x0102, 15);
  u16El(0x0028, 0x0103, 0);
  els.push({ tag: 0x7fe00010, vr: 'OW', data: new Uint8Array(4 * 4 * 2) });

  const metaBody = encodeExplicit([
    { tag: 0x00020002, vr: 'UI', data: padBytes(enc.encode('1.2.840.10008.5.1.4.1.1.2'), 'UI') },
    { tag: 0x00020003, vr: 'UI', data: padBytes(enc.encode(sopUID), 'UI') },
    { tag: 0x00020010, vr: 'UI', data: padBytes(enc.encode('1.2.840.10008.1.2.1'), 'UI') },
    { tag: 0x00020012, vr: 'UI', data: padBytes(enc.encode('1.2.826.0.1.3680043.8.498.1'), 'UI') },
  ]);
  const groupLen = new Uint8Array(12);
  const gdv = new DataView(groupLen.buffer);
  gdv.setUint16(0, 0x0002, true);
  gdv.setUint16(2, 0x0000, true);
  groupLen[4] = 'U'.charCodeAt(0);
  groupLen[5] = 'L'.charCodeAt(0);
  gdv.setUint16(6, 4, true);
  gdv.setUint32(8, metaBody.length, true);

  const body = encodeExplicit(els);
  const out = new Uint8Array(132 + groupLen.length + metaBody.length + body.length);
  out.set(enc.encode('DICM'), 128);
  let pos = 132;
  out.set(groupLen, pos);
  pos += groupLen.length;
  out.set(metaBody, pos);
  pos += metaBody.length;
  out.set(body, pos);
  return out;
}

async function parsePart10(
  name: string,
  opts: Parameters<typeof buildDicomBytes>[0],
): Promise<ParsedDicom> {
  const bytes = buildDicomBytes(opts);
  const file = new File([bytes.buffer as ArrayBuffer], name);
  const frames = await parseDicomFrames(file);
  expect(frames.length).toBe(1);
  return frames[0]!;
}

const BASE_STUDY: DicomWebStudy = {
  studyInstanceUID: '1.2.826.0.1.3680043.8.498.8100',
  patientID: 'PAT-QIDO-01',
  issuerOfPatientID: 'HOSP-A',
  patientAuthority: {
    issuer: 'HOSP-A',
    universalID: '1.2.840.100',
    universalIDType: 'ISO',
  },
};

describe('F-008 — QIDO-RS / WADO-RS patient identity cross-check', () => {
  it('1. accepts matching QIDO/WADO identity parsed from DICOM JSON (00100024) and Part-10 bytes', async () => {
    const qidoPayload = [
      {
        '0020000D': { vr: 'UI', Value: [BASE_STUDY.studyInstanceUID] },
        '00100020': { vr: 'LO', Value: ['PAT-QIDO-01'] },
        '00100021': { vr: 'LO', Value: ['HOSP-A'] },
        '00100024': {
          vr: 'SQ',
          Value: [
            {
              '00400032': { vr: 'UT', Value: ['1.2.840.100'] },
              '00400033': { vr: 'CS', Value: ['ISO'] },
            },
          ],
        },
      },
    ];
    const studies = await searchStudies('https://pacs.example/dicom-web', undefined, {}, {
      fetchImpl: async () => new Response(JSON.stringify(qidoPayload), { status: 200 }),
    });
    expect(studies).toHaveLength(1);
    const parsed = await parsePart10('ok.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(studies[0]!, [parsed]);
    expect(res.ok).toBe(true);
    expect(res.verifiedPatientKey).toBeTruthy();
  });

  it('2. refuses same PatientID with different IssuerOfPatientID', async () => {
    const parsed = await parsePart10('wrong-issuer.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-B',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [parsed]);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /authority mismatch/i.test(p))).toBe(true);
  });

  it('3. refuses different PatientID', async () => {
    const parsed = await parsePart10('wrong-pid.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-OTHER-99',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [parsed]);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /PatientID mismatch/i.test(p))).toBe(true);
  });

  it('4. refuses conflicting qualified authority (0010,0024 UniversalEntityID mismatch)', async () => {
    const parsed = await parsePart10('wrong-qual.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.999',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [parsed]);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /authority mismatch/i.test(p))).toBe(true);
  });

  it('5. refuses unexpected StudyInstanceUID', async () => {
    const parsed = await parsePart10('wrong-study.dcm', {
      studyUID: '1.2.826.0.1.3680043.8.498.9999',
      seriesUID: '1.2.826.0.1.3680043.8.498.9999.1',
      sopUID: '1.2.826.0.1.3680043.8.498.9999.1.1',
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [parsed]);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /StudyInstanceUID/i.test(p))).toBe(true);
  });

  it('6. refuses unexpected series or instance UID when expected sets are provided', async () => {
    const parsed = await parsePart10('unexpected-ser.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.99`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.99.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [parsed], {
      expectedSeriesUIDs: new Set([`${BASE_STUDY.studyInstanceUID}.1`]),
      expectedSopUIDs: new Set([`${BASE_STUDY.studyInstanceUID}.1.1`]),
    });
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /SeriesInstanceUID/i.test(p))).toBe(true);
    expect(res.problems.some((p) => /SOPInstanceUID/i.test(p))).toBe(true);
  });

  it('7. refuses mixed valid and invalid batch wholesale', async () => {
    const valid = await parsePart10('ok.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const foreign = await parsePart10('foreign.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.2`,
      patientID: 'PAT-OTHER',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [valid, foreign]);
    expect(res.ok).toBe(false);
  });

  it('8. fails closed on missing QIDO or WADO identity metadata (missing identity is never a match)', async () => {
    const noIssuerWado = await parsePart10('no-issuer.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
    });
    expect(verifyQidoWadoIdentity(BASE_STUDY, [noIssuerWado]).ok).toBe(false);

    const noIssuerQido: DicomWebStudy = {
      studyInstanceUID: BASE_STUDY.studyInstanceUID,
      patientID: 'PAT-QIDO-01',
    };
    expect(verifyQidoWadoIdentity(noIssuerQido, [noIssuerWado]).ok).toBe(false);

    const noPidQido: DicomWebStudy = {
      studyInstanceUID: BASE_STUDY.studyInstanceUID,
      issuerOfPatientID: 'HOSP-A',
    };
    expect(verifyQidoWadoIdentity(noPidQido, [noIssuerWado]).ok).toBe(false);
  });

  it('9. refuses duplicate SOPInstanceUIDs returned in WADO-RS batch', async () => {
    const a = await parsePart10('a.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const dup = await parsePart10('dup.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const res = verifyQidoWadoIdentity(BASE_STUDY, [a, dup]);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /Duplicate SOPInstanceUID/i.test(p))).toBe(true);
  });

  it('10. refuses patient launch scope violations', async () => {
    const parsed = await parsePart10('ok.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const launch: LaunchRequest = {
      token: 'tok',
      studyInstanceUIDs: ['1.2.826.0.1.3680043.8.498.1111'],
      studyInstanceUID: '1.2.826.0.1.3680043.8.498.1111',
      expiresAtSeconds: Math.floor(Date.now() / 1000) + 600,
    };
    const res = verifyQidoWadoIdentity(BASE_STUDY, [parsed], { launch });
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => /launch scope/i.test(p))).toBe(true);
  });

  it('11 & 12. checkImportBatch catches issuer conflict even when image 1 omits issuer; rejected retrieval allows clean valid recovery', async () => {
    const im1 = await parsePart10('im1.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.1`,
      patientID: 'PAT-QIDO-01',
    });
    const im2 = await parsePart10('im2.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.2`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
    });
    const im3 = await parsePart10('im3.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.3`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-B',
    });
    const batch = checkImportBatch([im1, im2, im3], []);
    expect(batch.accepted).toHaveLength(2);
    expect(batch.conflicts).toHaveLength(1);
    expect(batch.conflicts[0]!.message).toContain('HOSP-A');
    expect(batch.conflicts[0]!.message).toContain('HOSP-B');

    // Rejected retrieval followed by valid recovery
    const bad = verifyQidoWadoIdentity(BASE_STUDY, [im3]);
    expect(bad.ok).toBe(false);
    const imValid = await parsePart10('ok.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.4`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    expect(verifyQidoWadoIdentity(BASE_STUDY, [imValid]).ok).toBe(true);
  });

  it('13. accepts enhanced multi-frame DICOM sharing one SOPInstanceUID across distinct frames while rejecting duplicate frame numbers', async () => {
    const frameBytes = buildDicomBytes({
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.9`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    const baseParsed = await parsePart10('multiframe.dcm', {
      studyUID: BASE_STUDY.studyInstanceUID,
      seriesUID: `${BASE_STUDY.studyInstanceUID}.1`,
      sopUID: `${BASE_STUDY.studyInstanceUID}.1.9`,
      patientID: 'PAT-QIDO-01',
      issuer: 'HOSP-A',
      universalID: '1.2.840.100',
      universalIDType: 'ISO',
    });
    void frameBytes;
    const f1: ParsedDicom = { ...baseParsed, frameNumber: 1, numberOfFrames: 3, imageId: `${baseParsed.imageId}?frame=1` };
    const f2: ParsedDicom = { ...baseParsed, frameNumber: 2, numberOfFrames: 3, imageId: `${baseParsed.imageId}?frame=2` };
    const f3: ParsedDicom = { ...baseParsed, frameNumber: 3, numberOfFrames: 3, imageId: `${baseParsed.imageId}?frame=3` };

    const multiOk = verifyQidoWadoIdentity(BASE_STUDY, [f1, f2, f3], {
      expectedSeriesUIDs: new Set([`${BASE_STUDY.studyInstanceUID}.1`]),
      expectedSopUIDs: new Set([`${BASE_STUDY.studyInstanceUID}.1.9`]),
    });
    expect(multiOk.ok).toBe(true);

    // Duplicate frame 2 must still be rejected
    const dupFrame = verifyQidoWadoIdentity(BASE_STUDY, [f1, f2, f2]);
    expect(dupFrame.ok).toBe(false);
    expect(dupFrame.problems.some((p) => /Duplicate SOPInstanceUID/i.test(p))).toBe(true);
  });
});
