/**
 * suppressKnownWarnings.ts — PERF-011 (independent audit): the single
 * canonical console exclusion for the viewer.
 *
 * dcmjs logs one known-benign warning through console.error for
 * Implicit VR Little Endian files whose PixelData VR reads as `ox`:
 * `validationLog.error("Invalid vr type", "ox", "- using OW")`
 * (dcmjs build, createByTypeString). Substituting OW is correct for
 * 16-bit pixel data, so the message is noise — but it used to make
 * "zero console errors" checks fail and hid real errors in the noise.
 *
 * This filter drops ONLY that exact triple. The `xs` → US and
 * unknown → UN fallbacks stay visible, and every other console.error
 * passes through unchanged. Suppressions are counted on
 * `window.__viaraSuppressedVrWarnings` so the audit trail shows how
 * many were dropped.
 *
 * INSTALL ORDER MATTERS — this module MUST be the first import in
 * main.tsx, before anything that pulls in dcmjs: dcmjs's bundled
 * loglevel BINDS `console.error` at module-load time
 * (`bindMethod(console, methodName)`), so a filter installed after
 * the dcmjs import never sees those calls. Importing this module
 * first makes the bound method the filtered one.
 */
const SUPPRESSED_VR_WARNING: readonly unknown[] = [
  'Invalid vr type',
  'ox',
  '- using OW',
];

const originalConsoleError = console.error.bind(console);

console.error = (...args: unknown[]) => {
  if (
    args.length === SUPPRESSED_VR_WARNING.length &&
    SUPPRESSED_VR_WARNING.every((expected, i) => args[i] === expected)
  ) {
    const w = window as unknown as { __viaraSuppressedVrWarnings?: number };
    w.__viaraSuppressedVrWarnings = (w.__viaraSuppressedVrWarnings ?? 0) + 1;
    return;
  }
  originalConsoleError(...args);
};

export {};
