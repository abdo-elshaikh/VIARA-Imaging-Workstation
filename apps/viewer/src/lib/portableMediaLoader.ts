export interface PortableMediaManifestResponse {
  offlinePortable: boolean;
  hasDicomDir: boolean;
  reportPdfUrl: string | null;
  dicomFiles: string[];
  mediaManifest: {
    volumeLabel?: string;
    orderNumber?: string;
    discNumber?: number;
    totalDiscs?: number;
    objectCount?: number;
    deidentifiedForTeaching?: boolean;
    profileTarget?: string;
  } | null;
}

export function isPortableViewerMode(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') === 'portable';
}

export function isLocalFileOfflineFallback(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'file:' && !('viaraDesktop' in window);
}

/**
 * Loads DICOM files from the 127.0.0.1 loopback Portable Launcher (zero network, zero login, zero PACS credentials).
 */
export async function fetchPortableDiscFiles(): Promise<{
  manifest: PortableMediaManifestResponse;
  files: File[];
} | null> {
  if (typeof window === 'undefined') return null;
  if (!['127.0.0.1', 'localhost'].includes(window.location.hostname)) return null;

  const res = await fetch('/api/portable-manifest.json', { cache: 'no-store' });
  if (!res.ok) return null;
  const manifest = (await res.json()) as PortableMediaManifestResponse;
  if (!manifest?.offlinePortable || !Array.isArray(manifest.dicomFiles)) return null;

  const files: File[] = [];
  for (const relPath of manifest.dicomFiles) {
    const safeRel = String(relPath || '').replace(/^\/+/, '');
    if (!safeRel || safeRel.includes('..')) continue;
    const fRes = await fetch(`/${safeRel}`, { cache: 'no-store' });
    if (!fRes.ok) continue;
    const blob = await fRes.blob();
    const name = safeRel.split('/').pop() || 'dicom.dcm';
    files.push(new File([blob], name, { type: 'application/dicom' }));
  }
  return { manifest, files };
}
