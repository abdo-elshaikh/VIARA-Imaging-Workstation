/**
 * export.test.ts — Milestone F5 unit tests for export.ts.
 *
 * The F5 rules under test: metadata carries all UIDs + window + date;
 * the label is exactly "NON-DIAGNOSTIC — derived image"; an empty
 * viewport is refused (never a blank PNG presented as an image).
 */

import { describe, expect, it } from 'vitest';
import {
  buildExportMetadata,
  canExport,
  embedPngTextChunks,
  exportLabel,
  exportMetadataEntries,
  parsePngTextChunks,
  toLatin1Text,
} from './export';

const INPUT = {
  studyUID: '1.2.3.study',
  seriesUID: '1.2.3.series',
  sopUID: '1.2.3.sop',
  windowWidth: 400,
  windowCenter: 40,
  exportedAt: new Date('2026-12-01T07:00:00.000Z'),
};

describe('buildExportMetadata', () => {
  it('contains all three UIDs', () => {
    const meta = buildExportMetadata(INPUT);
    expect(meta).toContain('Study UID: 1.2.3.study');
    expect(meta).toContain('Series UID: 1.2.3.series');
    expect(meta).toContain('SOP UID: 1.2.3.sop');
  });

  it('contains the window width and center', () => {
    const meta = buildExportMetadata(INPUT);
    expect(meta).toContain('Window Width: 400');
    expect(meta).toContain('Window Center: 40');
  });

  it('contains the export date in readable form (A4-16: no raw ISO, no milliseconds)', () => {
    const meta = buildExportMetadata(INPUT);
    const line = meta.split('\n').find((l) => l.startsWith('Exported: '));
    expect(line).toBeDefined();
    // "01 Dec 2026, 09:00:00" — local time, fixed en-GB shape.
    expect(line).toMatch(/^Exported: \d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}:\d{2}$/);
    expect(line).not.toContain('T');
    expect(line).not.toMatch(/\.\d{3}Z/);
    // Round-trips to the same instant (within the local-timezone parse).
    const stamp = line!.slice('Exported: '.length);
    expect(Math.abs(new Date(stamp).getTime() - INPUT.exportedAt.getTime())).toBeLessThan(1000);
  });

  it('formats an ISO string export date readably (A4-16)', () => {
    const meta = buildExportMetadata({ ...INPUT, exportedAt: '2026-12-01T09:30:00.000Z' });
    const line = meta.split('\n').find((l) => l.startsWith('Exported: '));
    expect(line).toMatch(/^Exported: \d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}:\d{2}$/);
    expect(line).not.toContain('2026-12-01T09:30:00.000Z');
  });

  it('renders missing UIDs / window values as "—", never fabricated', () => {
    const meta = buildExportMetadata({});
    expect(meta).toContain('Study UID: —');
    expect(meta).toContain('Series UID: —');
    expect(meta).toContain('SOP UID: —');
    expect(meta).toContain('Window Width: —');
    expect(meta).toContain('Window Center: —');
    expect(meta).not.toContain('undefined');
    expect(meta).not.toContain('null');
  });

  it('defaults the export date to now when omitted', () => {
    const before = Date.now();
    const meta = buildExportMetadata({ studyUID: '1.2.3.study' });
    const after = Date.now();
    const line = meta.split('\n').find((l) => l.startsWith('Exported: '));
    expect(line).toBeDefined();
    const stamp = line!.slice('Exported: '.length);
    // A4-16: the stamp is a readable local date, not ISO — parse it back.
    const parsed = new Date(stamp).getTime();
    expect(Number.isNaN(parsed)).toBe(false);
    expect(parsed >= before - 1000 && parsed <= after + 1000).toBe(true);
  });

  it('is one field per line in a fixed order', () => {
    const lines = buildExportMetadata(INPUT).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toMatch(/^Study UID: /);
    expect(lines[1]).toMatch(/^Series UID: /);
    expect(lines[2]).toMatch(/^SOP UID: /);
    expect(lines[3]).toMatch(/^Window Width: /);
    expect(lines[4]).toMatch(/^Window Center: /);
    expect(lines[5]).toMatch(/^Exported: /);
  });
});

describe('exportLabel', () => {
  it('returns the exact non-diagnostic label', () => {
    expect(exportLabel()).toBe('NON-DIAGNOSTIC — derived image');
  });
});

describe('canExport', () => {
  it('refuses an empty viewport', () => {
    expect(canExport(false)).toBe(false);
  });

  it('allows export when an image is shown', () => {
    expect(canExport(true)).toBe(true);
  });
});

describe('Wave 1 — A3-01 display-transform line in export metadata', () => {
  it('records the active display transform when one is applied', () => {
    const meta = buildExportMetadata({ ...INPUT, displayTransform: 'rotation 90°, flip horizontal' });
    expect(meta).toContain('Display transform: rotation 90°, flip horizontal');
  });

  it('records a rotation-only transform', () => {
    const meta = buildExportMetadata({ ...INPUT, displayTransform: 'rotation 180°' });
    expect(meta).toContain('Display transform: rotation 180°');
  });

  it('omits the line entirely when no transform was applied (untransformed export is unchanged)', () => {
    const meta = buildExportMetadata(INPUT);
    expect(meta).not.toContain('Display transform');
  });

  it('ignores an empty transform string', () => {
    const meta = buildExportMetadata({ ...INPUT, displayTransform: '  ' });
    expect(meta).not.toContain('Display transform');
  });
});

describe('Wave 6 — A3-13 PNG text chunks (provenance survives footer cropping)', () => {
  // Independent CRC32 (test-side, not the module's pngCrc32) so the
  // chunk-integrity assertion does not trust the code under test.
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  function crc32(data: Uint8Array): number {
    let crc = 0xffffffff;
    for (const b of data) crc = table[(crc ^ b) & 0xff]! ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function chunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    const crcInput = new Uint8Array(4 + data.length);
    for (let i = 0; i < 4; i++) crcInput[i] = type.charCodeAt(i);
    crcInput.set(data, 4);
    view.setUint32(8 + data.length, crc32(crcInput));
    return out;
  }
  /** Minimal valid 1x1 grayscale PNG (signature + IHDR + IEND). */
  function minimalPng(): Uint8Array {
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = new Uint8Array(13);
    const v = new DataView(ihdr.buffer);
    v.setUint32(0, 1);
    v.setUint32(4, 1);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 0; // grayscale
    const png = new Uint8Array(8 + 25 + 12);
    png.set(sig, 0);
    png.set(chunk('IHDR', ihdr), 8);
    png.set(chunk('IEND', new Uint8Array(0)), 33);
    return png;
  }
  function chunkTypes(png: Uint8Array): string[] {
    const types: string[] = [];
    let o = 8;
    while (o + 8 <= png.length) {
      const len = new DataView(png.buffer, png.byteOffset + o, 4).getUint32(0);
      types.push(String.fromCharCode(...png.subarray(o + 4, o + 8)));
      if (types[types.length - 1] === 'IEND') break;
      o += 12 + len;
    }
    return types;
  }

  it('embeds the metadata entries and parses them back verbatim (incl. — and °)', () => {
    const entries = exportMetadataEntries({
      ...INPUT,
      displayTransform: 'rotation 90°, flip H',
    });
    const embedded = embedPngTextChunks(minimalPng(), entries);
    const parsed = parsePngTextChunks(embedded);
    // Two chunks per entry: tEXt (transliterated) first, iTXt (exact) second.
    expect(parsed).toHaveLength(entries.length * 2);
    const itxt = parsed.filter((e) => e.chunk === 'iTXt');
    expect(itxt.map(({ keyword, value }) => ({ keyword, value }))).toEqual(entries);
    expect(itxt.find((e) => e.keyword === 'Study UID')?.value).toBe('1.2.3.study');
    expect(itxt.find((e) => e.keyword === 'SOP UID')?.value).toBe('1.2.3.sop');
    expect(itxt.find((e) => e.keyword === 'Display transform')?.value).toBe(
      'rotation 90°, flip H',
    );
    expect(itxt.find((e) => e.keyword === 'Label')?.value).toBe(
      'NON-DIAGNOSTIC — derived image',
    );
    const text = parsed.filter((e) => e.chunk === 'tEXt');
    expect(text.map(({ keyword, value }) => ({ keyword, value }))).toEqual(
      entries.map((e) => ({ keyword: e.keyword, value: toLatin1Text(e.value) })),
    );
    expect(text.find((e) => e.keyword === 'Display transform')?.value).toBe(
      'rotation 90deg, flip H',
    );
    expect(text.find((e) => e.keyword === 'Label')?.value).toBe(
      'NON-DIAGNOSTIC - derived image',
    );
  });

  it('transliterates the export-only non-Latin-1 characters for tEXt', () => {
    expect(toLatin1Text('NON-DIAGNOSTIC — derived image')).toBe('NON-DIAGNOSTIC - derived image');
    expect(toLatin1Text('rotation 90°, flip H')).toBe('rotation 90deg, flip H');
    expect(toLatin1Text('—')).toBe('-');
    expect(toLatin1Text('plain ascii 123')).toBe('plain ascii 123');
  });

  it('inserts the text chunks immediately after IHDR, before IEND, with valid CRCs', () => {
    const entries = exportMetadataEntries(INPUT);
    const embedded = embedPngTextChunks(minimalPng(), entries);
    expect(chunkTypes(embedded)).toEqual([
      'IHDR',
      ...entries.flatMap(() => ['tEXt', 'iTXt']),
      'IEND',
    ]);
    // Every embedded chunk's stored CRC matches an independent CRC32.
    let o = 8;
    while (o + 8 <= embedded.length) {
      const len = new DataView(embedded.buffer, embedded.byteOffset + o, 4).getUint32(0);
      const type = String.fromCharCode(...embedded.subarray(o + 4, o + 8));
      const stored = new DataView(embedded.buffer, embedded.byteOffset + o + 8 + len, 4).getUint32(0);
      expect(crc32(embedded.subarray(o + 4, o + 8 + len))).toBe(stored);
      if (type === 'IEND') break;
      o += 12 + len;
    }
  });

  it('exportMetadataEntries matches the footer lines field-for-field', () => {
    const lines = buildExportMetadata({ ...INPUT, displayTransform: 'rotation 90°' }).split('\n');
    const entries = exportMetadataEntries({ ...INPUT, displayTransform: 'rotation 90°' });
    expect(entries.map((e) => `${e.keyword}: ${e.value}`)).toEqual([
      ...lines,
      `Label: ${exportLabel()}`,
    ]);
  });

  it('renders missing values as — in the chunks too, never fabricated', () => {
    const parsed = parsePngTextChunks(
      embedPngTextChunks(minimalPng(), exportMetadataEntries({})),
    );
    const itxt = parsed.filter((e) => e.chunk === 'iTXt');
    expect(itxt.find((e) => e.keyword === 'Study UID')?.value).toBe('—');
    expect(itxt.find((e) => e.keyword === 'Window Width')?.value).toBe('—');
    // The tEXt twin carries the same fields transliterated ('—' -> '-').
    const text = parsed.filter((e) => e.chunk === 'tEXt');
    expect(text.find((e) => e.keyword === 'Study UID')?.value).toBe('-');
    expect(parsed.some((e) => e.value.includes('undefined'))).toBe(false);
  });

  it('throws on non-PNG input and on a PNG without IHDR; parse returns [] for non-PNG', () => {
    expect(() => embedPngTextChunks(new Uint8Array([1, 2, 3]), [])).toThrow(/not a PNG/);
    expect(parsePngTextChunks(new Uint8Array([1, 2, 3]))).toEqual([]);
    expect(() => embedPngTextChunks(minimalPng(), [{ keyword: ' bad', value: 'x' }])).toThrow(
      /Invalid PNG text keyword/,
    );
  });
});
