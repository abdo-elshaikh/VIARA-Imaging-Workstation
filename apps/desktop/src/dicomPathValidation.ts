/**
 * dicomPathValidation.ts — validation for the desktop shell's
 * `viara:read-dicom-file` IPC channel (B-04 / SEC-05).
 *
 * Pure module: no Electron imports, so it is unit-testable from plain
 * Node (see scripts/test-ipc-validation.mjs) and reusable by main.ts.
 *
 * Threat model (audit AUD-04 / SEC-05): the renderer is untrusted
 * input. Before the fix the IPC handler read ANY local path ≤1 GiB
 * (e.g. ~/.ssh/id_ed25519) with the renderer unsandboxed, so a
 * renderer compromise meant arbitrary local file read. The handler
 * now enforces, in order:
 *
 *  1. Dialog allow-list — the path must have been returned by the
 *     native open-file dialog in this session (main.ts records every
 *     dialog result). The renderer cannot invent paths.
 *  2. Shape — non-empty string, absolute, no NUL byte, no
 *     dot-FILE name and no SENSITIVE dot-directory (.ssh, .gnupg,
 *     .config) after normalisation (A6-07: the old rule rejected ANY
 *     dot-component, which over-blocked legitimate DICOM under a
 *     benign hidden directory — e.g. the audit TMPDIR
 *     ~/workspace/.verify-tmp — and made the IPC suite
 *     environment-dependent).
 *  3. Extension — `.dcm` / `.dicom` (case-insensitive) or no
 *     extension at all (extensionless DICOM exports are common).
 *     Every other extension is refused.
 *  4. Symlink — the file itself must not be a symlink, and the
 *     resolved real path is re-checked (parent-directory symlinks
 *     cannot smuggle the read elsewhere).
 *  5. Size — at most MAX_READ_BYTES (1 GiB).
 *  6. Magic — the first 132 bytes must carry the DICOM preamble
 *     magic `DICM` at offset 128. A renamed text file, key, or
 *     database is refused even with a `.dcm` name.
 *
 * A file that fails any check is refused with an explicit error; the
 * caller (desktopBridge) surfaces it as an import error. Nothing is
 * read from disk beyond the 132-byte magic probe until every check
 * passes.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Refuse single-file reads above this size (DICOM files are far
 * smaller in practice; the cap is a guard against accidental huge
 * reads over IPC, not a clinical limit). */
export const MAX_READ_BYTES = 1024 * 1024 * 1024; // 1 GiB

/** DICOM preamble is 128 bytes, then the 4-byte `DICM` magic. */
export const DICOM_PREAMBLE_BYTES = 128;
export const DICOM_MAGIC = 'DICM';

const ALLOWED_EXTENSIONS = new Set(['.dcm', '.dicom']);

/**
 * A6-07 — dot-directories whose contents are never legitimate DICOM
 * locations: credential / config stores. Any OTHER dot-directory
 * (e.g. `.verify-tmp`, `.archive`, `~/.local/share`) is benign and
 * must not block a DICOM read. Dot-FILES (a file name starting with
 * '.') are always refused, whatever directory they sit in.
 */
const SENSITIVE_DOT_DIRECTORIES = new Set(['.ssh', '.gnupg', '.config']);

export interface DicomFileReadOptions {
  /**
   * Paths returned by the native open-file dialog this session
   * (normalised). When given, the requested path must be a member —
   * the renderer cannot invent paths. Omit only for tests that
   * exercise the other checks in isolation.
   */
  allowedPaths?: ReadonlySet<string>;
  /** Size cap override (tests use a small cap instead of a 1 GiB file). */
  maxBytes?: number;
}

function fail(message: string): never {
  throw new Error(`read-dicom-file: ${message}`);
}

/**
 * String-shape checks (steps 2–3): type, absolute, no NUL, no
 * dot-file name, no sensitive dot-directory, allowed extension. Pure
 * and synchronous; safe to call on any untrusted value. Returns the
 * normalised absolute path.
 */
export function validateDicomPathString(filePath: unknown): string {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    fail('filePath must be a non-empty string');
  }
  if (filePath.includes('\0')) {
    fail('filePath contains a NUL byte');
  }
  if (!path.isAbsolute(filePath)) {
    fail(`filePath must be absolute: ${filePath}`);
  }
  const normalized = path.normalize(filePath);
  const parts = normalized.split(path.sep);
  // After normalisation no '.' / '..' segments survive.
  for (const part of parts.slice(0, -1)) {
    // Directory components: only the sensitive credential/config
    // stores are refused (A6-07). A benign dot-directory
    // (.verify-tmp, .archive, ...) is a legitimate DICOM location.
    if (SENSITIVE_DOT_DIRECTORIES.has(part)) {
      fail(`sensitive dot-directory component is not readable: ${filePath}`);
    }
  }
  const fileName = parts[parts.length - 1] ?? '';
  if (fileName.startsWith('.')) {
    fail(`dotfile component is not readable: ${filePath}`);
  }
  const ext = path.extname(normalized).toLowerCase();
  if (ext !== '' && !ALLOWED_EXTENSIONS.has(ext)) {
    fail(
      `only DICOM files are readable (extension .dcm, .dicom, or none), got ${ext}: ${filePath}`,
    );
  }
  return normalized;
}

/** Read the first 132 bytes and require the DICM magic at offset 128. */
async function assertDicomMagic(filePath: string): Promise<void> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(DICOM_PREAMBLE_BYTES + DICOM_MAGIC.length);
    const { bytesRead } = await handle.read(
      buf,
      0,
      buf.length,
      0,
    );
    if (
      bytesRead < buf.length ||
      buf.subarray(DICOM_PREAMBLE_BYTES, buf.length).toString('ascii') !==
        DICOM_MAGIC
    ) {
      fail(`not a DICOM file (missing DICM magic at offset 128): ${filePath}`);
    }
  } finally {
    await handle?.close();
  }
}

/**
 * Full validation for one IPC read (steps 1–6). Resolves when the
 * file may be read; throws with a `read-dicom-file: …` message
 * otherwise. Does NOT read the file body — only the 132-byte magic
 * probe.
 */
export async function assertDicomFileReadable(
  filePath: unknown,
  options: DicomFileReadOptions = {},
): Promise<void> {
  const normalized = validateDicomPathString(filePath);
  if (options.allowedPaths !== undefined && !options.allowedPaths.has(normalized)) {
    fail(`path was not chosen in a native file dialog this session: ${filePath}`);
  }
  const maxBytes = options.maxBytes ?? MAX_READ_BYTES;
  const stat = await fs.promises.lstat(normalized);
  if (stat.isSymbolicLink()) {
    fail(`symlinks are not readable: ${filePath}`);
  }
  if (!stat.isFile()) {
    fail(`not a file: ${filePath}`);
  }
  if (stat.size > maxBytes) {
    fail(`file too large (${stat.size} bytes, cap ${maxBytes})`);
  }
  // Resolve parent-directory symlinks too, then re-check the resolved
  // path: a dialog-picked path under a symlinked directory must not
  // smuggle the read to a location the string checks would refuse.
  const resolved = await fs.promises.realpath(normalized);
  if (resolved !== normalized) {
    validateDicomPathString(resolved);
  }
  await assertDicomMagic(resolved);
}

/**
 * TOCTOU-safe single-handle DICOM file validation and read (F-014).
 *
 * Opens one FileHandle on the realpath-verified path, validates `fstat`
 * (regular file, size cap, and inode/dev consistency against `lstat`),
 * verifies the 132-byte `DICM` magic on that same open descriptor, and
 * reads the file body from that exact descriptor without re-opening by path.
 */
export async function readValidatedDicomFile(
  filePath: unknown,
  options: DicomFileReadOptions = {},
): Promise<Uint8Array> {
  const normalized = validateDicomPathString(filePath);
  if (options.allowedPaths !== undefined && !options.allowedPaths.has(normalized)) {
    fail(`path was not chosen in a native file dialog this session: ${filePath}`);
  }
  const maxBytes = options.maxBytes ?? MAX_READ_BYTES;
  const lstatInfo = await fs.promises.lstat(normalized);
  if (lstatInfo.isSymbolicLink()) {
    fail(`symlinks are not readable: ${filePath}`);
  }
  if (!lstatInfo.isFile()) {
    fail(`not a file: ${filePath}`);
  }
  if (lstatInfo.size > maxBytes) {
    fail(`file too large (${lstatInfo.size} bytes, cap ${maxBytes})`);
  }
  const resolved = await fs.promises.realpath(normalized);
  if (resolved !== normalized) {
    validateDicomPathString(resolved);
  }

  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(resolved, 'r');
    const fstat = await handle.stat();
    if (!fstat.isFile()) {
      fail(`opened descriptor is not a regular file: ${filePath}`);
    }
    if (fstat.size > maxBytes) {
      fail(`file too large (${fstat.size} bytes, cap ${maxBytes})`);
    }
    if (lstatInfo.ino !== 0 && fstat.ino !== 0 && (fstat.ino !== lstatInfo.ino || fstat.dev !== lstatInfo.dev)) {
      fail(`file changed between validation and open (TOCTOU detected): ${filePath}`);
    }
    const headerLen = DICOM_PREAMBLE_BYTES + DICOM_MAGIC.length;
    const header = Buffer.alloc(headerLen);
    const { bytesRead: headerRead } = await handle.read(header, 0, headerLen, 0);
    if (
      headerRead < headerLen ||
      header.subarray(DICOM_PREAMBLE_BYTES, headerLen).toString('ascii') !== DICOM_MAGIC
    ) {
      fail(`not a DICOM file (missing DICM magic at offset 128): ${filePath}`);
    }
    const totalLen = fstat.size;
    const body = Buffer.allocUnsafe(totalLen);
    header.copy(body, 0, 0, Math.min(headerRead, totalLen));
    let offset = Math.min(headerRead, totalLen);
    while (offset < totalLen) {
      const { bytesRead } = await handle.read(body, offset, totalLen - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return new Uint8Array(body.buffer, body.byteOffset, offset);
  } finally {
    await handle?.close();
  }
}

export const MAX_FOLDER_DEPTH = 4;
export const MAX_FOLDER_FILES = 2000;
export const MAX_FOLDER_TOTAL_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB

export interface DicomFolderEnumOptions {
  maxDepth?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export interface DicomFolderEnumerationResult {
  folderPath: string;
  files: string[];
  skippedUnsupported: number;
  skippedSymlinks: number;
  truncated: boolean;
}

function isWithinRoot(rootReal: string, candidateReal: string): boolean {
  if (candidateReal === rootReal) return true;
  const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
  if (process.platform === 'win32') {
    return candidateReal.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return candidateReal.startsWith(prefix);
}

/**
 * Safe, bounded main-process DICOM folder enumeration (F-019).
 *
 * Enforces:
 *  - Explicit recursion depth limit (`MAX_FOLDER_DEPTH = 4`)
 *  - File count (`MAX_FOLDER_FILES = 2000`) & cumulative size (`2 GiB`) caps
 *  - Rejects symlinks / reparse points and enforces realpath directory boundary
 *  - Skips dotfiles, sensitive dot-directories, and non-DICOM files (132-byte DICM probe)
 */
export async function enumerateDicomFolder(
  folderPath: unknown,
  options: DicomFolderEnumOptions = {},
): Promise<DicomFolderEnumerationResult> {
  if (typeof folderPath !== 'string' || folderPath.length === 0) {
    fail('folderPath must be a non-empty string');
  }
  if (folderPath.includes('\0')) {
    fail('folderPath contains a NUL byte');
  }
  if (!path.isAbsolute(folderPath)) {
    fail(`folderPath must be absolute: ${folderPath}`);
  }
  const normalized = path.normalize(folderPath);
  for (const part of normalized.split(path.sep)) {
    if (SENSITIVE_DOT_DIRECTORIES.has(part)) {
      fail(`sensitive dot-directory component is not readable: ${folderPath}`);
    }
  }
  const rootLstat = await fs.promises.lstat(normalized);
  if (rootLstat.isSymbolicLink()) {
    fail(`symlink folders are not allowed: ${folderPath}`);
  }
  if (!rootLstat.isDirectory()) {
    fail(`not a directory: ${folderPath}`);
  }
  const rootReal = await fs.promises.realpath(normalized);
  for (const part of rootReal.split(path.sep)) {
    if (SENSITIVE_DOT_DIRECTORIES.has(part)) {
      fail(`sensitive dot-directory component is not readable: ${rootReal}`);
    }
  }

  const maxDepth = options.maxDepth ?? MAX_FOLDER_DEPTH;
  const maxFiles = options.maxFiles ?? MAX_FOLDER_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_READ_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_FOLDER_TOTAL_BYTES;

  const files: string[] = [];
  let skippedUnsupported = 0;
  let skippedSymlinks = 0;
  let truncated = false;
  let capReached = false;
  let totalBytes = 0;

  async function walk(dir: string, depth: number): Promise<void> {
    if (capReached) return;
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (capReached) return;
      if (entry.name.startsWith('.')) {
        skippedUnsupported += 1;
        continue;
      }
      const childPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skippedSymlinks += 1;
        continue;
      }
      let lstatInfo: fs.Stats;
      try {
        lstatInfo = await fs.promises.lstat(childPath);
      } catch {
        skippedUnsupported += 1;
        continue;
      }
      if (lstatInfo.isSymbolicLink()) {
        skippedSymlinks += 1;
        continue;
      }
      let realChild: string;
      try {
        realChild = await fs.promises.realpath(childPath);
      } catch {
        skippedUnsupported += 1;
        continue;
      }
      if (!isWithinRoot(rootReal, realChild)) {
        skippedSymlinks += 1;
        continue;
      }

      if (lstatInfo.isDirectory()) {
        if (depth < maxDepth) {
          await walk(realChild, depth + 1);
        } else {
          truncated = true;
        }
        continue;
      }
      if (!lstatInfo.isFile()) {
        skippedUnsupported += 1;
        continue;
      }
      const ext = path.extname(realChild).toLowerCase();
      if (ext !== '' && !ALLOWED_EXTENSIONS.has(ext)) {
        skippedUnsupported += 1;
        continue;
      }
      if (lstatInfo.size > maxFileBytes) {
        skippedUnsupported += 1;
        continue;
      }
      if (files.length >= maxFiles || totalBytes + lstatInfo.size > maxTotalBytes) {
        truncated = true;
        capReached = true;
        return;
      }
      try {
        validateDicomPathString(realChild);
        await assertDicomMagic(realChild);
        files.push(realChild);
        totalBytes += lstatInfo.size;
      } catch {
        skippedUnsupported += 1;
      }
    }
  }

  await walk(rootReal, 0);
  return {
    folderPath: rootReal,
    files,
    skippedUnsupported,
    skippedSymlinks,
    truncated,
  };
}
