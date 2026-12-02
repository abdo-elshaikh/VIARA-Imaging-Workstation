// @vitest-environment jsdom
/**
 * suppressKnownWarnings.test.ts — RB-B-10 (Phase 3).
 *
 * dcmjs logs one known-benign warning per Implicit VR file whose
 * PixelData VR reads as an invalid type:
 * `validationLog.error("Invalid vr type", type, "- using OW"/US/UN)`
 * (dcmjs build, createByTypeString — lines 9974-9980). The `type`
 * varies ('ox', 'Ú', 'xs', …), so the old exact-triple filter only
 * caught ('Invalid vr type', 'ox', '- using OW') and the other
 * variants leaked into "zero console errors" checks.
 *
 * The module installs its filter at import time (it must be the
 * first import in main.tsx), so this test installs a stub
 * console.error FIRST, then dynamically imports the module so the
 * filter wraps the stub — pass-through calls land in `seen`.
 */
import { describe, expect, it } from 'vitest';

describe('suppressKnownWarnings (RB-B-10)', () => {
  it('swallows every dcmjs "Invalid vr type" fallback triple and passes everything else through', async () => {
    const seen: unknown[][] = [];
    const realError = console.error;
    console.error = (...args: unknown[]) => {
      seen.push(args);
    };
    try {
      await import('./suppressKnownWarnings');
      const w = window as unknown as { __viaraSuppressedVrWarnings?: number };
      const before = w.__viaraSuppressedVrWarnings ?? 0;
      console.error('Invalid vr type', 'ox', '- using OW');
      console.error('Invalid vr type', 'Ú', '- using US');
      console.error('Invalid vr type', 'xs', '- using US');
      console.error('Invalid vr type', '??', '- using UN');
      console.error('Invalid vr type', 'ox'); // wrong arity — must pass through
      console.error('a real error', { code: 1 }); // must pass through
      expect(seen).toEqual([
        ['Invalid vr type', 'ox'],
        ['a real error', { code: 1 }],
      ]);
      expect((w.__viaraSuppressedVrWarnings ?? 0) - before).toBe(4);
    } finally {
      console.error = realError;
    }
  });
});
