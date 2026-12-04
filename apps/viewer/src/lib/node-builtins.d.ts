/**
 * node-builtins.d.ts — minimal ambient declarations for the Node
 * builtins used by Vitest tests that read fixture files from disk
 * (e.g. dicom-import.test.ts real-file regression tests).
 *
 * The repo deliberately has no @types/node (the viewer ships to the
 * browser); adding the dependency for test-only file reads is out of
 * scope. These declarations cover only what the tests use. If
 * @types/node is ever added, delete this file — its declarations would
 * then be redundant.
 */
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array<ArrayBuffer>;
  export function readdirSync(path: string): string[];
  export function mkdtempSync(prefix: string): string;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function writeFileSync(path: string, data: Uint8Array | string): void;
}
declare module 'node:os' {
  export function tmpdir(): string;
}
declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args?: readonly string[],
    options?: { encoding?: string },
  ): string;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
  export function basename(path: string, ext?: string): string;
}
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}
declare module 'node:crypto' {
  export function createHash(algorithm: string): {
    update(data: Uint8Array): { digest(encoding: 'hex'): string };
  };
}
