import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Cornerstone3D notes:
// - @cornerstonejs/dicom-image-loader spawns its own decode web workers;
//   exclude it from Vite's dep pre-bundling so its worker URLs resolve.
// - The loader's worker is loaded as an ES module worker.
export default defineConfig({
  // Relative base: the verification build is served from a subpath
  // (e.g. localhost:4173/viewer-dist/), so assets must resolve relative
  // to index.html, not from the server root.
  base: './',
  plugins: [react()],
  resolve: {
    // Fix for the 2026-12-01 startup crash ("Class extends value
    // undefined is not a constructor or null"): xmlbuilder2 — pulled in
    // transitively via @kitware/vtk.js (Cornerstone) — does
    // `class XMLBuilderCBImpl extends require("events").EventEmitter`.
    // Vite externalises Node's `events` builtin for the browser to an
    // empty `__vite-browser-external` stub, so EventEmitter was
    // undefined and the whole chunk threw before React mounted.
    // Alias it to the `events` npm package (a browser EventEmitter).
    alias: { events: 'events' },
  },
  optimizeDeps: {
    exclude: ['@cornerstonejs/dicom-image-loader'],
  },
  worker: {
    format: 'es',
  },
});
