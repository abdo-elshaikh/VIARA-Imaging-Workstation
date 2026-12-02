/**
 * dicom-patch.mjs — minimal Part-10 DICOM reader / patcher for the
 * synthetic test files (Implicit VR Little Endian or Explicit VR
 * Little Endian datasets; file meta is always Explicit VR LE).
 *
 * Node built-ins only. Used by the P4 (v0.2.0) STOW-RS round-trip
 * tests and probes to mint FRESH instances from a synthetic .dcm:
 * a STOW round-trip must store a study the mock has never seen, so
 * the test clones e.g. IM-0001.dcm with new Study/Series/SOP UIDs,
 * a new PatientID and an IssuerOfPatientID, then uploads it and
 * retrieves it again. Re-uploading the original file would only
 * exercise the duplicate-SOP path.
 *
 * What it does:
 *   - readDicomTags(buffer, tagKeys) — top-level tag values of a
 *     Part-10 file (no sequences are descended into; PixelData is
 *     located but never decoded).
 *   - patchDicom(buffer, changes) — returns a NEW Buffer with the
 *     listed tags replaced (or inserted in tag order when absent).
 *     File meta is kept consistent: MediaStorageSOPInstanceUID
 *     (0002,0003) follows a changed SOPInstanceUID (0008,0018) and
 *     the group length (0002,0000) is recomputed.
 *
 * Honest limits (it throws instead of guessing):
 *   - undefined-length elements / sequences / items are refused
 *     (the synthetic files have none — every element carries a
 *     defined length);
 *   - only Implicit VR LE (1.2.840.10008.1.2) and Explicit VR LE
 *     (1.2.840.10008.1.2.1) datasets are supported — Big Endian is
 *     refused;
 *   - only string VRs (UI/LO/SH/PN/CS/DA/DT/TM) and 16-bit numeric
 *     VRs (US/SS) plus IS (ASCII integer) can be written;
 *   - tag values are validated lightly (UI: digits/dots, <= 64 chars).
 *
 * PixelData bytes are copied verbatim — a patched file decodes to
 * the exact same pixels as its source.
 */

const IMPLICIT_VR_LE = '1.2.840.10008.1.2';
const EXPLICIT_VR_LE = '1.2.840.10008.1.2.1';
const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UC', 'UR', 'UT', 'UN']);
const STRING_VRS = new Set(['UI', 'LO', 'SH', 'PN', 'CS', 'DA', 'DT', 'TM', 'AE', 'AS', 'DS', 'IS', 'LT', 'ST', 'UT']);

function tagKey(group, elem) {
  return group.toString(16).padStart(4, '0') + elem.toString(16).padStart(4, '0');
}

function fail(message) {
  throw new Error(`dicom-patch: ${message}`);
}

/**
 * Walk the top-level elements of a buffer region.
 * `explicit` selects the Explicit VR LE element layout; implicit
 * elements are always tag + uint32 length + value.
 * Yields { group, elem, key, vr, headerLength, length, valueStart, valueEnd }.
 * Throws on undefined lengths and on item/delimitation tags.
 */
function* walkElements(buf, start, end, explicit) {
  let off = start;
  while (off + 8 <= end) {
    const group = buf.readUInt16LE(off);
    const elem = buf.readUInt16LE(off + 2);
    if (group === 0xfffe) {
      fail(`sequence/item tag (${tagKey(group, elem)}) — undefined-length structures are not supported`);
    }
    let vr = null;
    let headerLength;
    let length;
    if (explicit) {
      vr = buf.toString('latin1', off + 4, off + 6);
      if (LONG_VRS.has(vr)) {
        if (off + 12 > end) fail('truncated explicit-VR long-form element header');
        length = buf.readUInt32LE(off + 8);
        headerLength = 12;
      } else {
        length = buf.readUInt16LE(off + 6);
        headerLength = 8;
      }
    } else {
      length = buf.readUInt32LE(off + 4);
      headerLength = 8;
    }
    if (length === 0xffffffff) {
      fail(`undefined-length element (${tagKey(group, elem)}) is not supported`);
    }
    const valueStart = off + headerLength;
    const valueEnd = valueStart + length;
    if (valueEnd > end) fail(`element (${tagKey(group, elem)}) overruns its container`);
    yield { group, elem, key: tagKey(group, elem), vr, headerLength, length, valueStart, valueEnd };
    off = valueEnd;
  }
  if (off !== end) fail(`trailing ${end - off} byte(s) after the last element`);
}

/** Parse the file meta (group 0002, Explicit VR LE) and the dataset layout. */
function parseFile(buf) {
  if (!Buffer.isBuffer(buf)) fail('expected a Buffer');
  if (buf.length < 132 || buf.toString('latin1', 128, 132) !== 'DICM') {
    fail('not a Part-10 file (missing 128-byte preamble + "DICM")');
  }
  const meta = [];
  // File meta is Explicit VR LE and runs until the first non-0002
  // group; the generator is lazy, so breaking here never walks the
  // (possibly Implicit VR) dataset as if it were Explicit VR.
  for (const el of walkElements(buf, 132, buf.length, true)) {
    if (el.group !== 0x0002) break;
    meta.push(el);
  }
  const metaElements = meta;
  if (metaElements.length === 0) fail('no file-meta (0002) elements');
  const metaEnd = metaElements[metaElements.length - 1].valueEnd;
  let transferSyntaxUID = IMPLICIT_VR_LE; // default when absent
  for (const el of metaElements) {
    if (el.key === '00020010') {
      transferSyntaxUID = buf
        .toString('latin1', el.valueStart, el.valueEnd)
        .replace(/\0/g, '')
        .trim();
    }
  }
  let explicit;
  if (transferSyntaxUID === IMPLICIT_VR_LE) explicit = false;
  else if (transferSyntaxUID === EXPLICIT_VR_LE) explicit = true;
  else fail(`unsupported Transfer Syntax UID ${transferSyntaxUID} (only Implicit/Explicit VR LE)`);
  const dataset = [...walkElements(buf, metaEnd, buf.length, explicit)];
  return { preamble: buf.subarray(0, 132), metaElements, metaEnd, transferSyntaxUID, explicit, dataset };
}

function decodeString(buf, el) {
  return buf.toString('latin1', el.valueStart, el.valueEnd).replace(/\0/g, '').trim();
}

/**
 * Read top-level tag values. `tagKeys` are 8-hex-digit keys such as
 * '0020000d' (case-insensitive). Returns a Map key -> { vr, value }
 * where value is the raw value Buffer; use asString/asNumber to decode.
 * Absent tags are absent from the map (never null-padded guesses).
 */
export function readDicomTags(buffer, tagKeys) {
  const wanted = new Set([...tagKeys].map((k) => String(k).toLowerCase()));
  const { metaElements, dataset } = parseFile(buffer);
  const out = new Map();
  // File-meta tags (0002,xxxx) are readable the same way; dataset
  // tags win on a (never-occurring) key collision.
  for (const el of [...metaElements, ...dataset]) {
    if (!wanted.has(el.key)) continue;
    out.set(el.key, { vr: el.vr, value: Buffer.from(buffer.subarray(el.valueStart, el.valueEnd)) });
  }
  return out;
}

/** Decode a tag value read by readDicomTags as a trimmed string. */
export function tagAsString(entry) {
  if (!entry) return undefined;
  return entry.value.toString('latin1').replace(/\0/g, '').trim();
}

/**
 * Decode a US/SS (uint16 LE) or IS (ASCII integer) tag value as a
 * number. `vrHint` supplies the VR for Implicit VR files, whose
 * elements carry no VR in the file (`entry.vr` is null there).
 */
export function tagAsNumber(entry, vrHint) {
  if (!entry) return undefined;
  const vr = entry.vr ?? vrHint;
  if (vr === 'US' || vr === 'SS') {
    if (entry.value.length < 2) return undefined;
    return vr === 'US' ? entry.value.readUInt16LE(0) : entry.value.readInt16LE(0);
  }
  const n = Number.parseInt(entry.value.toString('latin1').trim(), 10);
  return Number.isNaN(n) ? undefined : n;
}

/** Extract raw PixelData bytes (single-frame, uncompressed files). */
export function readPixelDataBytes(buffer) {
  const { dataset } = parseFile(buffer);
  const px = dataset.find((el) => el.key === '7fe00010');
  if (!px) fail('PixelData (7FE0,0010) not found');
  return Buffer.from(buffer.subarray(px.valueStart, px.valueEnd));
}

function encodeValue(vr, value) {
  let raw;
  if (typeof value === 'number') {
    if (vr === 'US' || vr === 'SS') {
      raw = Buffer.alloc(2);
      if (vr === 'US') raw.writeUInt16LE(value, 0);
      else raw.writeInt16LE(value, 0);
      return raw;
    }
    if (vr === 'UL' || vr === 'SL') {
      raw = Buffer.alloc(4);
      if (vr === 'UL') raw.writeUInt32LE(value, 0);
      else raw.writeInt32LE(value, 0);
      return raw;
    }
    // IS and friends are ASCII.
    raw = Buffer.from(String(value), 'latin1');
  } else {
    raw = Buffer.from(String(value), 'latin1');
  }
  if (vr === 'UI' && !/^[0-9.]*$/.test(String(value))) {
    fail(`invalid UID value ${JSON.stringify(value)} (digits and dots only)`);
  }
  if (vr === 'UI' && String(value).length > 64) fail(`UID longer than 64 characters: ${value}`);
  // DICOM pads UI with NUL, every other string VR with a space.
  if (raw.length % 2 === 1) raw = Buffer.concat([raw, Buffer.from([vr === 'UI' ? 0x00 : 0x20])]);
  return raw;
}

function encodeElement(group, elem, vr, value, explicit) {
  const header = Buffer.alloc(explicit ? (LONG_VRS.has(vr) ? 12 : 8) : 8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(elem, 2);
  const raw = encodeValue(vr, value);
  if (explicit) {
    header.write(vr, 4, 2, 'latin1');
    if (LONG_VRS.has(vr)) {
      header.writeUInt32LE(raw.length, 8);
    } else {
      if (raw.length > 0xffff) fail(`explicit-VR short-form value too long (${raw.length} bytes)`);
      header.writeUInt16LE(raw.length, 6);
    }
  } else {
    header.writeUInt32LE(raw.length, 4);
  }
  return Buffer.concat([header, raw]);
}

/**
 * Clone a Part-10 file with tags replaced or inserted.
 * `changes`: [{ tag: '0020000d', vr: 'UI', value: '1.2.3…' }, ...].
 * Insertion keeps ascending tag order. MediaStorageSOPInstanceUID
 * (0002,0003) follows a changed SOPInstanceUID (0008,0018), and
 * (0002,0000) is recomputed. Returns a new Buffer; the input is
 * never mutated.
 */
export function patchDicom(buffer, changes) {
  const parsed = parseFile(buffer);
  const byKey = new Map(changes.map((c) => [String(c.tag).toLowerCase(), c]));
  for (const c of changes) {
    if (!/^[0-9a-f]{8}$/i.test(String(c.tag))) fail(`bad tag ${JSON.stringify(c.tag)} (want 8 hex digits)`);
    if (typeof c.vr !== 'string' || c.vr.length !== 2) fail(`bad VR for tag ${c.tag}`);
  }
  const sopChange = byKey.get('00080018');
  const metaSopValue = sopChange ? sopChange.value : undefined;

  // --- dataset ---
  const outDataset = [];
  const inserted = new Set();
  const changeKeysSorted = [...byKey.keys()].sort();
  const flushInsertsBefore = (key) => {
    for (const ck of changeKeysSorted) {
      if (inserted.has(ck) || ck >= key) continue;
      const c = byKey.get(ck);
      const group = Number.parseInt(ck.slice(0, 4), 16);
      const elem = Number.parseInt(ck.slice(4), 16);
      outDataset.push(encodeElement(group, elem, c.vr, c.value, parsed.explicit));
      inserted.add(ck);
    }
  };
  for (const el of parsed.dataset) {
    flushInsertsBefore(el.key);
    const change = byKey.get(el.key);
    if (change) {
      const vr = parsed.explicit ? el.vr ?? change.vr : change.vr;
      outDataset.push(encodeElement(el.group, el.elem, vr, change.value, parsed.explicit));
      inserted.add(el.key);
    } else {
      outDataset.push(Buffer.from(buffer.subarray(el.valueStart - el.headerLength, el.valueEnd)));
    }
  }
  flushInsertsBefore('fffffffe'); // remaining inserts go after the last element
  const datasetBuf = Buffer.concat(outDataset);

  // --- file meta: rebuild with (0002,0000) recomputed and (0002,0003)
  // following a SOP UID change. Meta elements are Explicit VR LE.
  const metaParts = [];
  let metaBodyLength = 0;
  for (const el of parsed.metaElements) {
    if (el.key === '00020000') continue; // recomputed below
    let bytes;
    if (el.key === '00020003' && metaSopValue !== undefined) {
      bytes = encodeElement(0x0002, 0x0003, 'UI', metaSopValue, true);
    } else {
      bytes = Buffer.from(buffer.subarray(el.valueStart - el.headerLength, el.valueEnd));
    }
    metaParts.push(bytes);
    metaBodyLength += bytes.length;
  }
  const groupLength = encodeElement(0x0002, 0x0000, 'UL', metaBodyLength, true);
  const metaBuf = Buffer.concat([groupLength, ...metaParts]);

  return Buffer.concat([Buffer.from(parsed.preamble), metaBuf, datasetBuf]);
}
