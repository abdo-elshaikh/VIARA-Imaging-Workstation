#!/usr/bin/env node
/**
 * Copy the viewer's production build into apps/desktop/viewer-dist/
 * for packaging. This copies a BUILD ARTIFACT only — it does not fork
 * or duplicate viewer source. The copy is gitignored and regenerated
 * on every pack; the viewer source of truth stays apps/viewer/.
 *
 * Refuses to run when apps/viewer/dist is missing or stale-looking
 * (no index.html / no bundle), so a pack never ships an empty shell.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const src = path.resolve(desktopDir, '..', 'viewer', 'dist');
const dest = path.join(desktopDir, 'viewer-dist');

const indexHtml = path.join(src, 'index.html');
if (!fs.existsSync(indexHtml)) {
  console.error(`copy-viewer-dist: viewer build not found at ${src}`);
  console.error('Run `npm run build` in apps/viewer first.');
  process.exit(1);
}
const assets = path.join(src, 'assets');
const bundles = fs.existsSync(assets)
  ? fs.readdirSync(assets).filter((f) => f.startsWith('index-') && f.endsWith('.js'))
  : [];
if (bundles.length === 0) {
  console.error(`copy-viewer-dist: no viewer JS bundle in ${assets} — refusing.`);
  process.exit(1);
}

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });
const copied = fs.readdirSync(dest);
console.log(`copy-viewer-dist: ${src} -> ${dest}`);
console.log(`  bundle: ${bundles.join(', ')} (${copied.length} top-level entries)`);
