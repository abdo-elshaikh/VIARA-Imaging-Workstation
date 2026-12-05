/**
 * dicomPathValidation.ts — validation & scoped import authorization for the
 * desktop shell's `viara:read-dicom-file` and `viara:open-dicom-folder-files`
 * IPC channels (B-04 / SEC-05 / F-014 / F-019 / NEW-V4-08).
 *
 * Pure module: no Electron imports, so it is unit-testable from plain
 * Node (see scripts/test-ipc-validation.mjs and scripts/test-folder-and-toctou.mjs)
 * and reusable by main.ts.
 *
 * Security boundary notes:
 *  - Narrowly scoped grants bind each authorized file to its selected root
 *    folder (if any), expected realpath, inode/dev/size observed at selection
 *    or enumeration time, a bounded TTL, explicit revocation, and a cumulative
 *    actual-bytes-read cap.
 *  - Single-handle open + intermediate-directory lstat walk + root containment
 *    + fstat/magic/truncation/growth checks substantially narrow filesystem
 *    race windows (including intermediate-directory symlink/junction swaps),
 *    without claiming absolute OS-kernel TOCTOU impossibility across all
 *    filesystems.
 */
import crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Refuse single-file reads above this size (1 GiB). */
export const MAX_READ_BYTES = 1024 * 1024 * 1024; // 1 GiB

/** DICOM preamble is 128 bytes, then the 4-byte `DICM` magic. */
export const DICOM_PREAMBLE_BYTES = 128;
export const DICOM_MAGIC = 'DICM';

export const MAX_FOLDER_DEPTH = 4;
export const MAX_FOLDER_FILES = 2000;
export const MAX_FOLDER_TOTAL_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const DEFAULT_GRANT_TTL_MS = 10 * 60 * 1000; // 10 minutes

const ALLOWED_EXTENSIONS = new Set(['.dcm', '.dicom']);

/**
 * A6-07 / NEW-V4-08 — dot-directories whose contents are never legitimate
 * DICOM locations: credential / config stores. Compared case-insensitively
 * on Windows so `.SSH`, `.Gnupg`, `.Config` are blocked identically.
 */
const SENSITIVE_DOT_DIRECTORIES = new Set(['.ssh', '.gnupg', '.config']);

function isSensitiveDotDirectory(segment: string): boolean {
  const key = process.platform === 'win32' ? segment.toLowerCase() : segment;
  return SENSITIVE_DOT_DIRECTORIES.has(key);
}

export function canonicalPathKey(p: string): string {
  const norm = path.normalize(p);
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

export function samePath(a: string, b: string): boolean {
  return canonicalPathKey(a) === canonicalPathKey(b);
}

export function isWithinRoot(rootReal: string, candidateReal: string): boolean {
  const rootKey = canonicalPathKey(rootReal);
  const candKey = canonicalPathKey(candidateReal);
  if (candKey === rootKey) return true;
  const prefix = rootKey.endsWith(path.sep) ? rootKey : rootKey + path.sep;
  return candKey.startsWith(prefix);
}

export interface AuthorizedFileGrant {
  grantId: string;
  normalizedPath: string;
  expectedRealPath: string;
  rootRealPath: string | null;
  expectedIno: number;
  expectedDev: number;
  expectedSize: number;
  expiresAtMs: number;
}

interface ImportGrantRecord {
  grantId: string;
  rootRealPath: string | null;
  createdAtMs: number;
  expiresAtMs: number;
  maxTotalBytes: number;
  actualBytesRead: number;
  revoked: boolean;
  files: Map<string, AuthorizedFileGrant>;
}

export interface DicomEnumeratedFileEntry {
  path: string;
  realPath: string;
  size: number;
  ino: number;
  dev: number;
}

export interface DicomFolderEnumOptions {
  maxDepth?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export interface DicomFolderEnumerationResult {
  folderPath: string;
  files: string[];
  fileEntries: DicomEnumeratedFileEntry[];
  skippedUnsupported: number;
  skippedSymlinks: number;
  truncated: boolean;
}

export interface DicomFileReadOptions {
  /**
   * Legacy flat allow-list (retained for isolated unit tests).
   * Production main.ts uses `authorizationStore` for scoped root-bound grants.
   */
  allowedPaths?: ReadonlySet<string>;
  /** Scoped root-bound, TTL-limited, revocable import authorization store (NEW-V4-08). */
  authorizationStore?: ImportAuthorizationStore;
  /** Size cap override (tests use a small cap instead of a 1 GiB file). */
  maxBytes?: number;
  /** Clock override for deterministic TTL expiration tests. */
  nowMs?: number;
}

function fail(message: string): never {
  throw new Error(`read-dicom-file: ${message}`);
}

/**
 * String-shape checks (steps 2–3): type, absolute, no NUL, no
 * dot-file name, no sensitive dot-directory (case-insensitive on Windows),
 * allowed extension. Pure and synchronous.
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
  for (const part of parts.slice(0, -1)) {
    if (isSensitiveDotDirectory(part)) {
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

/**
 * Walk every intermediate path component strictly below `rootReal` up to
 * `targetPath` and verify via `lstat` that NO intermediate directory or
 * leaf component was replaced with a symlink or NTFS junction/reparse point.
 */
async function assertNoSymlinkSegmentsBelowRoot(
  rootReal: string,
  targetPath: string,
): Promise<void> {
  const normRoot = path.normalize(rootReal);
  const normTarget = path.normalize(targetPath);
  if (!isWithinRoot(normRoot, normTarget)) {
    fail(`path escapes authorized folder root: ${targetPath}`);
  }
  const rel = path.relative(normRoot, normTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    fail(`path escapes authorized folder root: ${targetPath}`);
  }
  const segments = rel.split(path.sep).filter((s) => s.length > 0);
  let cur = normRoot;
  for (const seg of segments) {
    cur = path.join(cur, seg);
    const st = await fs.promises.lstat(cur);
    if (st.isSymbolicLink()) {
      fail(`intermediate or leaf symlink/reparse point detected inside authorized folder: ${cur}`);
    }
  }
}

/**
 * Scoped, bounded-lifetime, revocable authorization store for desktop
 * file and folder imports (NEW-V4-08).
 */
export class ImportAuthorizationStore {
  private readonly grants = new Map<string, ImportGrantRecord>();

  async registerFiles(
    filePaths: string[],
    options: { ttlMs?: number; maxTotalBytes?: number; nowMs?: number } = {},
  ): Promise<string> {
    const now = options.nowMs ?? Date.now();
    const ttlMs = options.ttlMs ?? DEFAULT_GRANT_TTL_MS;
    const maxTotalBytes = options.maxTotalBytes ?? MAX_FOLDER_TOTAL_BYTES;
    const grantId = crypto.randomUUID();
    const files = new Map<string, AuthorizedFileGrant>();

    for (const rawPath of filePaths) {
      try {
        const normalized = validateDicomPathString(rawPath);
        const lstatInfo = await fs.promises.lstat(normalized);
        if (lstatInfo.isSymbolicLink() || !lstatInfo.isFile()) continue;
        const resolved = await fs.promises.realpath(normalized);
        if (!samePath(resolved, normalized)) {
          validateDicomPathString(resolved);
        }
        const entry: AuthorizedFileGrant = {
          grantId,
          normalizedPath: normalized,
          expectedRealPath: resolved,
          rootRealPath: null,
          expectedIno: lstatInfo.ino,
          expectedDev: lstatInfo.dev,
          expectedSize: lstatInfo.size,
          expiresAtMs: now + ttlMs,
        };
        files.set(canonicalPathKey(normalized), entry);
      } catch {
        // Invalid files are not granted authorization
      }
    }

    this.grants.set(grantId, {
      grantId,
      rootRealPath: null,
      createdAtMs: now,
      expiresAtMs: now + ttlMs,
      maxTotalBytes,
      actualBytesRead: 0,
      revoked: false,
      files,
    });
    return grantId;
  }

  registerFolderEnumeration(
    enumResult: DicomFolderEnumerationResult,
    options: { ttlMs?: number; maxTotalBytes?: number; nowMs?: number } = {},
  ): string {
    const now = options.nowMs ?? Date.now();
    const ttlMs = options.ttlMs ?? DEFAULT_GRANT_TTL_MS;
    const maxTotalBytes = options.maxTotalBytes ?? MAX_FOLDER_TOTAL_BYTES;
    const grantId = crypto.randomUUID();
    const files = new Map<string, AuthorizedFileGrant>();

    for (const entry of enumResult.fileEntries) {
      const normalized = path.normalize(entry.path);
      const grant: AuthorizedFileGrant = {
        grantId,
        normalizedPath: normalized,
        expectedRealPath: entry.realPath,
        rootRealPath: enumResult.folderPath,
        expectedIno: entry.ino,
        expectedDev: entry.dev,
        expectedSize: entry.size,
        expiresAtMs: now + ttlMs,
      };
      files.set(canonicalPathKey(normalized), grant);
    }

    this.grants.set(grantId, {
      grantId,
      rootRealPath: enumResult.folderPath,
      createdAtMs: now,
      expiresAtMs: now + ttlMs,
      maxTotalBytes,
      actualBytesRead: 0,
      revoked: false,
      files,
    });
    return grantId;
  }

  lookupFileGrant(normalizedPath: string, nowMs: number = Date.now()): AuthorizedFileGrant {
    const key = canonicalPathKey(normalizedPath);
    let sawRevokedOrExpired = false;
    // Search newest grants first
    const all = Array.from(this.grants.values()).reverse();
    for (const rec of all) {
      const hit = rec.files.get(key);
      if (!hit) continue;
      if (rec.revoked) {
        sawRevokedOrExpired = true;
        continue;
      }
      if (nowMs > rec.expiresAtMs || nowMs > hit.expiresAtMs) {
        sawRevokedOrExpired = true;
        continue;
      }
      return hit;
    }
    if (sawRevokedOrExpired) {
      fail(`authorization grant expired or revoked for path: ${normalizedPath}`);
    }
    fail(`path was not chosen in a native file dialog this session: ${normalizedPath}`);
  }

  chargeActualBytes(grantId: string, bytes: number): void {
    const rec = this.grants.get(grantId);
    if (!rec || rec.revoked) {
      fail('authorization grant is no longer active');
    }
    if (rec.actualBytesRead + bytes > rec.maxTotalBytes) {
      fail(
        `cumulative folder read limit exceeded (${rec.actualBytesRead + bytes} bytes, cap ${rec.maxTotalBytes})`,
      );
    }
    rec.actualBytesRead += bytes;
  }

  revokeGrant(grantId: string): boolean {
    const rec = this.grants.get(grantId);
    if (!rec) return false;
    rec.revoked = true;
    return true;
  }

  pruneExpired(nowMs: number = Date.now()): void {
    for (const [id, rec] of this.grants.entries()) {
      if (rec.revoked || nowMs > rec.expiresAtMs) {
        this.grants.delete(id);
      }
    }
  }
}

/** Read the first 132 bytes and require the DICM magic at offset 128. */
async function assertDicomMagic(filePath: string): Promise<void> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(DICOM_PREAMBLE_BYTES + DICOM_MAGIC.length);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    if (
      bytesRead < buf.length ||
      buf.subarray(DICOM_PREAMBLE_BYTES, buf.length).toString('ascii') !== DICOM_MAGIC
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
  if (options.allowedPaths !== undefined) {
    const hasMatch =
      options.allowedPaths.has(normalized) ||
      (process.platform === 'win32' &&
        Array.from(options.allowedPaths).some((p) => samePath(p, normalized)));
    if (!hasMatch) {
      fail(`path was not chosen in a native file dialog this session: ${filePath}`);
    }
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
  const resolved = await fs.promises.realpath(normalized);
  if (!samePath(resolved, normalized)) {
    validateDicomPathString(resolved);
  }
  await assertDicomMagic(resolved);
}

/**
 * Scoped, root-bound, single-handle DICOM file validation and read (F-014 / NEW-V4-08).
 *
 * Enforces:
 *  1. Active scoped grant (non-expired, non-revoked) OR legacy allowedPaths.
 *  2. If folder-scoped: intermediate-directory symlink/junction lstat walk
 *     AND strict realpath containment inside `rootRealPath`.
 *  3. Exact realpath match against authorized `expectedRealPath`.
 *  4. Single open `FileHandle`: `fstat` regular-file, size cap, inode/dev
 *     consistency against both `lstat` and enumeration-time metadata, size
 *     stability, 132-byte `DICM` magic, truncation/growth detection during
 *     read, and cumulative actual-bytes-read cap enforcement.
 */
export async function readValidatedDicomFile(
  filePath: unknown,
  options: DicomFileReadOptions = {},
): Promise<Uint8Array> {
  const normalized = validateDicomPathString(filePath);
  const nowMs = options.nowMs ?? Date.now();
  let activeGrant: AuthorizedFileGrant | null = null;

  if (options.authorizationStore !== undefined) {
    activeGrant = options.authorizationStore.lookupFileGrant(normalized, nowMs);
  } else if (options.allowedPaths !== undefined) {
    const hasMatch =
      options.allowedPaths.has(normalized) ||
      (process.platform === 'win32' &&
        Array.from(options.allowedPaths).some((p) => samePath(p, normalized)));
    if (!hasMatch) {
      fail(`path was not chosen in a native file dialog this session: ${filePath}`);
    }
  }

  // If folder-scoped, walk EVERY intermediate directory component below rootRealPath
  // before touching the file, rejecting substituted symlinks / NTFS junctions.
  if (activeGrant?.rootRealPath) {
    await assertNoSymlinkSegmentsBelowRoot(activeGrant.rootRealPath, normalized);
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
  if (!samePath(resolved, normalized)) {
    validateDicomPathString(resolved);
  }

  if (activeGrant) {
    if (activeGrant.rootRealPath && !isWithinRoot(activeGrant.rootRealPath, resolved)) {
      fail(`resolved path escapes authorized folder root: ${filePath}`);
    }
    if (!samePath(resolved, activeGrant.expectedRealPath)) {
      fail(`resolved path changed since authorization (substitution detected): ${filePath}`);
    }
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
      fail(`file changed between lstat and open: ${filePath}`);
    }
    if (activeGrant) {
      if (
        activeGrant.expectedIno !== 0 &&
        fstat.ino !== 0 &&
        (fstat.ino !== activeGrant.expectedIno || fstat.dev !== activeGrant.expectedDev)
      ) {
        fail(`file identity changed since folder authorization: ${filePath}`);
      }
      if (fstat.size !== activeGrant.expectedSize) {
        fail(
          `file size changed since authorization (${fstat.size} vs ${activeGrant.expectedSize} bytes): ${filePath}`,
        );
      }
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
      if (bytesRead === 0) {
        fail(`file truncated during read (${offset} of ${totalLen} bytes): ${filePath}`);
      }
      offset += bytesRead;
    }
    // Probe 1 byte past totalLen to detect file growth during read
    const probe = Buffer.alloc(1);
    const { bytesRead: extraRead } = await handle.read(probe, 0, 1, totalLen);
    if (extraRead > 0) {
      fail(`file grew during read (mutation detected): ${filePath}`);
    }

    if (activeGrant && options.authorizationStore) {
      options.authorizationStore.chargeActualBytes(activeGrant.grantId, offset);
    }

    return new Uint8Array(body.buffer, body.byteOffset, offset);
  } finally {
    await handle?.close();
  }
}

/**
 * Safe, bounded main-process DICOM folder enumeration (F-019 / NEW-V4-08).
 *
 * Enforces:
 *  - Explicit recursion depth limit (`MAX_FOLDER_DEPTH = 4`)
 *  - File count (`MAX_FOLDER_FILES = 2000`) & cumulative size (`2 GiB`) caps
 *  - Rejects symlinks / reparse points and enforces realpath directory boundary
 *  - Skips dotfiles, case-insensitive sensitive dot-directories, and non-DICOM files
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
    if (isSensitiveDotDirectory(part)) {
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
    if (isSensitiveDotDirectory(part)) {
      fail(`sensitive dot-directory component is not readable: ${rootReal}`);
    }
  }

  const maxDepth = options.maxDepth ?? MAX_FOLDER_DEPTH;
  const maxFiles = options.maxFiles ?? MAX_FOLDER_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_READ_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_FOLDER_TOTAL_BYTES;

  const files: string[] = [];
  const fileEntries: DicomEnumeratedFileEntry[] = [];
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
        fileEntries.push({
          path: realChild,
          realPath: realChild,
          size: lstatInfo.size,
          ino: lstatInfo.ino,
          dev: lstatInfo.dev,
        });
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
    fileEntries,
    skippedUnsupported,
    skippedSymlinks,
    truncated,
  };
}
