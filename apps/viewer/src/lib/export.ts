/**
 * export.ts — PNG export derivation metadata (Milestone F5).
 *
 * Pure module: no canvas, no Cornerstone, no DOM. The coordinator
 * wires the actual canvas capture (see the F4/F5 delivery report);
 * this module only decides WHAT an export carries and WHEN it is
 * refused.
 *
 * F5 rule: an exported PNG carries derivation metadata (Study/Series/
 * SOP UID, window WW/WL, export date) and a visible
 * "NON-DIAGNOSTIC — derived image" label. Export of an empty viewport
 * is refused with an explicit message — never a blank PNG presented
 * as an image.
 */

/** The exact label every exported PNG must carry (F5). */
export const NON_DIAGNOSTIC_LABEL = 'NON-DIAGNOSTIC — derived image';

/** Returns the exact non-diagnostic label for exported images. */
export function exportLabel(): string {
  return NON_DIAGNOSTIC_LABEL;
}

export interface ExportMetadataInput {
  studyUID?: string;
  seriesUID?: string;
  sopUID?: string;
  windowWidth?: number;
  windowCenter?: number;
  /** Defaults to now when omitted. Accepts a Date or an ISO string. */
  exportedAt?: Date | string;
  /**
   * A3-01 — the display transform applied to the exported image
   * (e.g. `rotation 90°, flip H`), rendered as its own metadata
   * line so an export can be traced back to the view it came from.
   * Omitted when the view is untransformed.
   */
  displayTransform?: string;
}

function fmtUid(value: string | undefined): string {
  return value === undefined || value === '' ? '—' : value;
}

function fmtWindow(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value) ? '—' : String(value);
}

/**
 * A4-16 — exported timestamps are rendered readably, not as raw ISO
 * strings with milliseconds: a fixed, locale-independent
 * `01 Dec 2026, 09:30:00` form (local time). Readable next to the
 * otherwise polished metadata table, and it wraps at spaces, never
 * mid-token, in the 300 px inspector panel. The format is fixed
 * (en-GB, explicit fields) rather than the ambient locale so the
 * stamped PNG metadata and the unit tests are deterministic.
 */
export function formatExportDate(date: Date): string {
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function fmtExportedAt(value: Date | string | undefined): string {
  if (value === undefined) return formatExportDate(new Date());
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return value === '' ? '—' : String(value);
  return formatExportDate(date);
}

/**
 * Derivation metadata lines for an exported PNG. Missing UIDs / window
 * values render as "—" — they are never fabricated. One line per
 * field, in a fixed order, so the coordinator can stamp them verbatim
 * onto the PNG (e.g. as a tEXt chunk / drawn caption) and the panel
 * can render them line by line.
 */
export function buildExportMetadata(input: ExportMetadataInput): string {
  const lines = [
    `Study UID: ${fmtUid(input.studyUID)}`,
    `Series UID: ${fmtUid(input.seriesUID)}`,
    `SOP UID: ${fmtUid(input.sopUID)}`,
    `Window Width: ${fmtWindow(input.windowWidth)}`,
    `Window Center: ${fmtWindow(input.windowCenter)}`,
    `Exported: ${fmtExportedAt(input.exportedAt)}`,
  ];
  // A3-01: record the display transform so the export is traceable
  // to the view it came from (untransformed exports carry no line).
  if (input.displayTransform && input.displayTransform.trim() !== '') {
    lines.push(`Display transform: ${input.displayTransform.trim()}`);
  }
  return lines.join('\n');
}

/**
 * Export gate: false for an empty viewport — the caller must refuse
 * the export with an explicit message and never produce a blank PNG
 * presented as an image. `hasImage` means the viewport currently
 * shows a loaded image (not merely an empty stack / placeholder).
 */
export function canExport(hasImage: boolean): boolean {
  return hasImage === true;
}

// ---------------------------------------------------------------------------
// A3-13 — derivation metadata embedded in the PNG file itself (tEXt
// + iTXt chunks), in addition to the footer burned into the pixels.
// Cropping the footer used to strip ALL provenance from the file; the
// embedded chunks survive cropping, so a derived image circulating
// without its footer still carries its Study/Series/SOP UID, window,
// export date and NON-DIAGNOSTIC label.
//
// TWO chunk flavours per field, in this order:
//  - tEXt (Latin-1, transliterated) — the finding's literal ask, and
//    the flavour every PNG reader understands, including old tools.
//  - iTXt (UTF-8, exact) — carries the values verbatim ('—', '°'),
//    which tEXt cannot encode. Dict-based readers (e.g. Pillow's
//    im.text) keep the later iTXt value for a repeated keyword.
// All chunks are inserted immediately after IHDR (the first chunk of
// every PNG). Pure functions: no canvas, no DOM — the caller (App.tsx)
// passes the PNG bytes from canvas.toBlob and downloads the returned
// bytes.
// ---------------------------------------------------------------------------

/** One PNG text-chunk entry: keyword (ASCII, 1–79 chars) + UTF-8 value. */
export interface PngTextEntry {
  keyword: string;
  value: string;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** PNG CRC32 (ISO 3309) over the chunk type + data bytes. */
export function pngCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32BE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
}

function readUint32BE(data: Uint8Array, offset: number): number {
  return (
    ((data[offset]! << 24) |
      (data[offset + 1]! << 16) |
      (data[offset + 2]! << 8) |
      data[offset + 3]!) >>>
    0
  );
}

/**
 * Assemble one PNG chunk: length + type + data + CRC32 over type+data.
 * Shared by the tEXt / iTXt builders.
 */
function assembleChunk(type: readonly number[], data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  chunk.set(type, 4);
  chunk.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(type, 0);
  crcInput.set(data, 4);
  writeUint32BE(chunk, 8 + data.length, pngCrc32(crcInput));
  return chunk;
}

/** PNG keyword rules (1–79 bytes, printable Latin-1, no leading / trailing / consecutive spaces). */
function assertValidKeyword(keyword: string): void {
  if (
    keyword.length < 1 ||
    keyword.length > 79 ||
    keyword.startsWith(' ') ||
    keyword.endsWith(' ') ||
    keyword.includes('  ') ||
    /[^\x20-\x7e]/.test(keyword)
  ) {
    // Our keywords are fixed ASCII constants, but the check fails
    // loudly rather than writing a non-conformant chunk that other
    // readers would ignore.
    throw new Error(`Invalid PNG text keyword: ${JSON.stringify(keyword)}`);
  }
}

/**
 * Transliterate a metadata value to Latin-1 for the tEXt chunk: the
 * only non-Latin-1 characters the export can produce are the em dash
 * ('—', in the missing-value placeholder and the label) and the degree
 * sign ('°', in display transforms). Anything else non-Latin-1 becomes
 * '?' so the tEXt chunk is always encodable.
 */
export function toLatin1Text(value: string): string {
  return value
    .replace(/—/g, '-')
    .replace(/°/g, 'deg')
    .replace(/[^\x00-\xFF]/g, '?');
}

/** One tEXt chunk: keyword NUL + Latin-1 text. */
function buildTEXtChunk(keyword: string, value: string): Uint8Array {
  assertValidKeyword(keyword);
  const latin1 = toLatin1Text(value);
  const data = new Uint8Array(keyword.length + 1 + latin1.length);
  for (let i = 0; i < keyword.length; i++) data[i] = keyword.charCodeAt(i);
  data[keyword.length] = 0;
  for (let i = 0; i < latin1.length; i++) data[keyword.length + 1 + i] = latin1.charCodeAt(i);
  return assembleChunk([0x74, 0x45, 0x58, 0x74], data); // 'tEXt'
}

function buildITXtChunk(keyword: string, value: string): Uint8Array {
  assertValidKeyword(keyword);
  const encoder = new TextEncoder();
  const keywordBytes = encoder.encode(keyword);
  const textBytes = encoder.encode(value);
  // iTXt data: keyword NUL, compression flag (0 = none), compression
  // method (0), language tag (empty, NUL), translated keyword (empty,
  // NUL), UTF-8 text.
  const data = new Uint8Array(keywordBytes.length + 1 + 1 + 1 + 1 + 1 + textBytes.length);
  let o = 0;
  data.set(keywordBytes, o);
  o += keywordBytes.length;
  data[o++] = 0; // keyword terminator
  data[o++] = 0; // compression flag: uncompressed
  data[o++] = 0; // compression method
  data[o++] = 0; // language tag: empty
  data[o++] = 0; // translated keyword: empty
  data.set(textBytes, o);
  return assembleChunk([0x69, 0x54, 0x58, 0x74], data); // 'iTXt'
}

/**
 * Insert TWO chunks per entry immediately after the IHDR chunk — a
 * tEXt chunk (Latin-1, transliterated) first, then an iTXt chunk
 * (UTF-8, exact) — so the finding's literal tEXt ask and the exact
 * values both hold. Throws on non-PNG input or a PNG whose first
 * chunk is not IHDR — the caller surfaces that as an export error
 * rather than silently shipping a footer-only PNG. Returns a new byte
 * array; the input is not modified.
 */
export function embedPngTextChunks(png: Uint8Array, entries: PngTextEntry[]): Uint8Array<ArrayBuffer> {
  if (png.length < 8 || !PNG_SIGNATURE.every((b, i) => png[i] === b)) {
    throw new Error('embedPngTextChunks: input is not a PNG file.');
  }
  if (png.length < 8 + 8 || readUint32BE(png, 8) !== 13) {
    throw new Error('embedPngTextChunks: PNG has no IHDR chunk.');
  }
  const type = String.fromCharCode(png[12]!, png[13]!, png[14]!, png[15]!);
  if (type !== 'IHDR') {
    throw new Error('embedPngTextChunks: first PNG chunk is not IHDR.');
  }
  const insertAt = 8 + 12 + 13; // signature + IHDR chunk (length+type+data+crc)
  const chunks = entries.flatMap((e) => [
    buildTEXtChunk(e.keyword, e.value),
    buildITXtChunk(e.keyword, e.value),
  ]);
  const added = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(png.length + added);
  out.set(png.subarray(0, insertAt), 0);
  let o = insertAt;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  out.set(png.subarray(insertAt), o);
  return out;
}

/** A parsed PNG text-chunk entry, with the chunk flavour it came from. */
export interface ParsedPngTextEntry extends PngTextEntry {
  chunk: 'tEXt' | 'iTXt';
}

/**
 * Parse the tEXt / iTXt chunks of a PNG into entries, in file order.
 * Used by the A3-13 regression test (and any consumer that needs to
 * prove an export carries its provenance). Unknown/malformed chunks
 * are skipped; a non-PNG input returns [].
 */
export function parsePngTextChunks(png: Uint8Array): ParsedPngTextEntry[] {
  const entries: ParsedPngTextEntry[] = [];
  if (png.length < 8 || !PNG_SIGNATURE.every((b, i) => png[i] === b)) return entries;
  const latin1 = new TextDecoder('iso-8859-1');
  const utf8 = new TextDecoder('utf-8');
  let o = 8;
  while (o + 8 <= png.length) {
    const length = readUint32BE(png, o);
    const type = String.fromCharCode(png[o + 4]!, png[o + 5]!, png[o + 6]!, png[o + 7]!);
    const dataStart = o + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > png.length) break;
    if (type === 'tEXt' || type === 'iTXt') {
      const data = png.subarray(dataStart, dataEnd);
      const nul = data.indexOf(0);
      if (nul > 0) {
        const keyword = latin1.decode(data.subarray(0, nul));
        if (type === 'tEXt') {
          entries.push({ chunk: 'tEXt', keyword, value: latin1.decode(data.subarray(nul + 1)) });
        } else {
          // iTXt: compression flag + method + language tag + translated
          // keyword, then UTF-8 text. Compressed entries are skipped
          // (this writer never produces them).
          let p = nul + 1;
          if (p + 2 <= data.length && data[p] === 0) {
            p += 2;
            const langEnd = data.indexOf(0, p);
            if (langEnd >= 0) {
              p = langEnd + 1;
              const transEnd = data.indexOf(0, p);
              if (transEnd >= 0) {
                entries.push({ chunk: 'iTXt', keyword, value: utf8.decode(data.subarray(transEnd + 1)) });
              }
            }
          }
        }
      }
    }
    if (type === 'IEND') break;
    o = dataEnd + 4;
  }
  return entries;
}

/**
 * The derivation-metadata entries for an export, in the same fixed
 * order as buildExportMetadata's lines, plus the NON-DIAGNOSTIC label
 * as its own entry. The footer lines and the embedded chunks are built
 * from the same input, so they can never disagree.
 */
export function exportMetadataEntries(input: ExportMetadataInput): PngTextEntry[] {
  const entries: PngTextEntry[] = [
    { keyword: 'Study UID', value: fmtUid(input.studyUID) },
    { keyword: 'Series UID', value: fmtUid(input.seriesUID) },
    { keyword: 'SOP UID', value: fmtUid(input.sopUID) },
    { keyword: 'Window Width', value: fmtWindow(input.windowWidth) },
    { keyword: 'Window Center', value: fmtWindow(input.windowCenter) },
    { keyword: 'Exported', value: fmtExportedAt(input.exportedAt) },
  ];
  if (input.displayTransform && input.displayTransform.trim() !== '') {
    entries.push({ keyword: 'Display transform', value: input.displayTransform.trim() });
  }
  entries.push({ keyword: 'Label', value: NON_DIAGNOSTIC_LABEL });
  return entries;
}
