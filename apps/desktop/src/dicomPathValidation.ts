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
