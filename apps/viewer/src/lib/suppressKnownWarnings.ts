/**
 * suppressKnownWarnings.ts — PERF-011 (independent audit): the single
 * canonical console exclusion for the viewer.
 *
 * dcmjs logs one known-benign warning through console.error for
 * Implicit VR Little Endian files whose PixelData VR reads as an
 * invalid type (dcmjs build, createByTypeString, lines 9974-9980):
 * `validationLog.error("Invalid vr type", type, "- using OW"/US/UN)`
 * — the fallback VR depends on the element (OW for pixel data, US
 * for `xs`, UN for unknown), and `type` itself varies ('ox', 'Ú',
 * 'xs', …). Substituting the fallback VR is correct, so the message
 * is noise — but it used to make "zero console errors" checks fail
 * and hid real errors in the noise.
 *
 * RB-B-10 (Phase 3): the old filter matched ONLY the exact triple
 * ('Invalid vr type', 'ox', '- using OW'), so the US/UN variants
 * and every other `type` leaked through. The filter now drops ANY
 * triple of that shape — first arg the literal string, second arg
 * any string (the invalid VR), third arg one of the three fallback
 * phrases dcmjs emits. Anything else (wrong arity, other first/third
 * args) passes through unchanged. Suppressions are counted on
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
const DCMJS_FALLBACK_VRS: readonly string[] = ['- using OW', '- using US', '- using UN'];

const originalConsoleError = console.error.bind(console);

console.error = (...args: unknown[]) => {
  if (
    args.length === 3 &&
    args[0] === 'Invalid vr type' &&
    typeof args[1] === 'string' &&
    typeof args[2] === 'string' &&
    (DCMJS_FALLBACK_VRS as readonly string[]).includes(args[2])
  ) {
    const w = window as unknown as { __viaraSuppressedVrWarnings?: number };
    w.__viaraSuppressedVrWarnings = (w.__viaraSuppressedVrWarnings ?? 0) + 1;
    return;
  }
  originalConsoleError(...args);
};

export {};
