import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDicomDirBuffer,
  deidentifyDicomBuffer,
  parseDicomPart10Metadata,
  validateDicomDirFile,
  type DicomDirSourceEntry,
  type DicomDirValidationResult
} from './dicomdirBuilder';

export type OpticalMediaType = 'CD-R' | 'DVD-R' | 'DVD+R' | 'DVD-RW' | 'DVD+RW' | 'BD-R' | 'BD-RE' | 'ISO' | 'USB' | 'FOLDER';

/** Conservative usable capacities in bytes (accounting for optical lead-in/lead-out and ISO9660/UDF overhead) */
export const MEDIA_USABLE_CAPACITY_BYTES: Record<OpticalMediaType, number> = {
  'CD-R': 680 * 1024 * 1024,
  'DVD-R': 4380 * 1024 * 1024,
  'DVD+R': 4370 * 1024 * 1024,
  'DVD-RW': 4350 * 1024 * 1024,
  'DVD+RW': 4350 * 1024 * 1024,
  'BD-R': 23800 * 1024 * 1024,
  'BD-RE': 23200 * 1024 * 1024,
  ISO: 64 * 1024 * 1024 * 1024,
  USB: 64 * 1024 * 1024 * 1024,
  FOLDER: 256 * 1024 * 1024 * 1024
};

export interface MediaSourceFile {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  localPath: string;
  sizeBytes: number;
}

export interface MediaCapacityPlan {
  fitsSingleDisc: boolean;
  discCount: number;
  mediaType: OpticalMediaType;
  usableCapacityBytes: number;
  totalPayloadBytes: number;
  fixedOverheadPerDiscBytes: number;
  recommendedAlternatives: string[];
  discs: Array<{
    discNumber: number;
    totalDiscs: number;
    objectCount: number;
    payloadBytes: number;
    objects: MediaSourceFile[];
  }>;
}

export interface PackagedMediaVolume {
  discNumber: number;
  totalDiscs: number;
  volumeLabel: string;
  rootDir: string;
  dicomDirPath: string;
  manifestPath: string;
  objectCount: number;
  totalBytes: number;
  manifestSha256: string;
  dicomDirValidation: DicomDirValidationResult;
}

export interface ReadBackVerificationReport {
  verified: boolean;
  checkedAtUtc: string;
  targetRoot: string;
  discNumber: number;
  totalDiscs: number;
  expectedObjectCount: number;
  verifiedObjectCount: number;
  sha256Mismatches: string[];
  missingFiles: string[];
  dicomDirValid: boolean;
  dicomDirErrors: string[];
  reportPdfPresent: boolean | null;
  portableViewerPresent: boolean | null;
  secretLeakCheckPassed: boolean;
  patientIdentityConsistent: boolean;
  errors: string[];
}

const FILESYSTEM_OVERHEAD_BYTES = 12 * 1024 * 1024; // 12 MiB conservative ISO9660+Joliet+UDF+DICOMDIR margin
export const MAX_SINGLE_DICOM_BYTES = 512 * 1024 * 1024; // 512 MiB safety limit per object
export const MAX_VOLUME_DICOM_OBJECTS = 5000;

/**
 * Privacy-preserving ISO9660/Joliet volume label (max 16 chars uppercase, ZERO patient name/DOB).
 */
export function buildPrivacyPreservingVolumeLabel(discNumber: number, totalDiscs: number, jobId: string): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '').slice(2); // YYMMDD
  const suffix = String(jobId || '0000').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) || '0000';
  if (totalDiscs > 1) {
    return `VIARA_D${discNumber}O${totalDiscs}_${suffix}`.slice(0, 16);
  }
  return `VIARA_${datePart}_${suffix}`.slice(0, 16);
}

/**
 * Plans single-disc or controlled multi-disc distribution.
 * Never silently drops any DICOM object.
 */
export function planMediaVolumes(params: {
  mediaType: OpticalMediaType;
  actualDriveCapacityBytes?: number | null;
  objects: MediaSourceFile[];
  portableViewerBytes?: number;
  pdfReportBytes?: number;
}): MediaCapacityPlan {
  const usableCapacityBytes =
    params.actualDriveCapacityBytes && params.actualDriveCapacityBytes > 0
      ? Math.floor(params.actualDriveCapacityBytes * 0.96)
      : MEDIA_USABLE_CAPACITY_BYTES[params.mediaType] || MEDIA_USABLE_CAPACITY_BYTES['DVD-R'];

  const fixedOverheadPerDiscBytes =
    FILESYSTEM_OVERHEAD_BYTES
    + Math.max(0, params.portableViewerBytes || 0)
    + Math.max(0, params.pdfReportBytes || 0);

  const availableForDicomPerDisc = usableCapacityBytes - fixedOverheadPerDiscBytes;
  if (availableForDicomPerDisc <= 0) {
    throw new Error(
      `Selected media (${params.mediaType}, ${Math.round(usableCapacityBytes / (1024 * 1024))} MiB) cannot fit required viewer/report overhead (${Math.round(fixedOverheadPerDiscBytes / (1024 * 1024))} MiB). Use larger media (DVD-R/BD-R), USB, or ISO export.`
    );
  }

  const totalDicomBytes = params.objects.reduce((sum, o) => sum + Math.max(0, o.sizeBytes), 0);
  const totalPayloadBytes = totalDicomBytes + fixedOverheadPerDiscBytes;

  const discs: Array<{ objects: MediaSourceFile[]; bytes: number }> = [];
  let currentObjects: MediaSourceFile[] = [];
  let currentBytes = 0;

  for (const obj of params.objects) {
    if (obj.sizeBytes > availableForDicomPerDisc) {
      throw new Error(
        `Single DICOM object (${obj.sopInstanceUid}, ${Math.round(obj.sizeBytes / (1024 * 1024))} MiB) exceeds single-disc payload capacity. Use larger media (DVD-R/BD-R), USB, or ISO.`
      );
    }
    if (currentObjects.length > 0 && currentBytes + obj.sizeBytes > availableForDicomPerDisc) {
      discs.push({ objects: currentObjects, bytes: currentBytes });
      currentObjects = [];
      currentBytes = 0;
    }
    currentObjects.push(obj);
    currentBytes += obj.sizeBytes;
  }
  if (currentObjects.length > 0) {
    discs.push({ objects: currentObjects, bytes: currentBytes });
  }

  const totalDiscs = Math.max(1, discs.length);
  const recommendedAlternatives: string[] = [];
  if (totalDiscs > 1) {
    if (params.mediaType === 'CD-R' && totalPayloadBytes <= MEDIA_USABLE_CAPACITY_BYTES['DVD-R']) {
      recommendedAlternatives.push('Use DVD-R / DVD+R (4.7 GB) for single-disc delivery');
    } else if (totalPayloadBytes <= MEDIA_USABLE_CAPACITY_BYTES['BD-R']) {
      recommendedAlternatives.push('Use BD-R (25 GB) for single-disc delivery');
    }
    recommendedAlternatives.push('Export to USB flash drive');
    recommendedAlternatives.push('Create ISO image file');
  }

  return {
    fitsSingleDisc: totalDiscs === 1,
    discCount: totalDiscs,
    mediaType: params.mediaType,
    usableCapacityBytes,
    totalPayloadBytes,
    fixedOverheadPerDiscBytes,
    recommendedAlternatives,
    discs: discs.map((d, idx) => ({
      discNumber: idx + 1,
      totalDiscs,
      objectCount: d.objects.length,
      payloadBytes: d.bytes + fixedOverheadPerDiscBytes,
      objects: d.objects
    }))
  };
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function copyDirRecursive(src: string, dst: string): number {
  let bytes = 0;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      bytes += copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
      bytes += fs.statSync(dstPath).size;
    }
  }
  return bytes;
}

function buildBilingualReadme(params: {
  volumeLabel: string;
  discNumber: number;
  totalDiscs: number;
  orderNumber: string;
  objectCount: number;
  includePdfReport: boolean;
  includePortableViewer: boolean;
  deidentified: boolean;
}): string {
  return [
    '====================================================================',
    'VIARA MEDICAL IMAGING MEDIA — PORTABLE DATA FOR IMAGING (IHE PDI)',
    '====================================================================',
    `Volume Label   : ${params.volumeLabel}`,
    `Disc Sequence  : Disc ${params.discNumber} of ${params.totalDiscs}`,
    `Examination Ref: ${params.orderNumber || 'N/A'}`,
    `DICOM Objects  : ${params.objectCount}`,
    `De-identified  : ${params.deidentified ? 'YES (Teaching/Research Export)' : 'NO (Clinical Study Export)'}`,
    '',
    '--- ENGLISH INSTRUCTIONS ---',
    '1. This disc contains standard DICOM Part 10 images with a root DICOMDIR',
    '   compatible with PACS workstations (Weasis, Horos, OsiriX, RadiAnt, VIARA).',
    '2. Automatic execution (autorun) is intentionally disabled for security.',
    params.includePortableViewer
      ? '3. To view images offline without installation: open the VIEWER folder\n   and launch VIARA_Portable_Viewer.exe (Windows) or open INDEX.HTM.'
      : '3. Import this disc into any DICOM-compliant viewer via the root DICOMDIR.',
    params.includePdfReport
      ? '4. Finalized Radiology Report PDF is located in: REPORT/FINAL_REPORT.pdf'
      : '4. No PDF radiology report was included on this disc.',
    '',
    'NOTICE: VIARA Portable Viewer is an engineering staging build (NOT FOR',
    'PRIMARY CLINICAL DIAGNOSIS). Original DICOM files in /DICOM/ are unmodified.',
    '',
    '--- التعليمات باللغة العربية ---',
    '1. يحتوي هذا القرص على صور أشعة طبية بصيغة DICOM القياسية مع ملف فهرس DICOMDIR',
    '   متوافق مع أنظمة PACS وعوارض الأشعة الطبية المعتمدة.',
    '2. تم تعطيل التشغيل التلقائي (Autorun) عمداً لحماية أمن المعلومات.',
    params.includePortableViewer
      ? '3. لعرض الصور بدون إنترنت أو تثبيت: افتح مجلد VIEWER وشغّل VIARA_Portable_Viewer.exe\n   أو افتح ملف INDEX.HTM.'
      : '3. يمكنك استيراد القرص مباشرة عبر ملف DICOMDIR في أي عارض DICOM طبي.',
    params.includePdfReport
      ? '4. التقرير الطبي المعتمد بصيغة PDF موجود داخل المجلد: REPORT/FINAL_REPORT.pdf'
      : '4. لم يتم تضمين تقرير PDF مع هذا القرص.',
    '',
    'تنبيه: العارض المحمول مخصص للعرض المساعد فقط؛ الملفات الأصلية داخل مجلد DICOM',
    'محفوظة بدقتها الكاملة دون أي ضغط فاقد للجودة.',
    '====================================================================',
    ''
  ].join('\r\n');
}

function buildBilingualIndexHtml(params: {
  volumeLabel: string;
  discNumber: number;
  totalDiscs: number;
  orderNumber: string;
  objectCount: number;
  includePdfReport: boolean;
  includePortableViewer: boolean;
  manifestSha256: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>VIARA DICOM Media — ${params.volumeLabel}</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #080c11; color: #e2e8f0; margin: 0; padding: 24px; }
  .card { max-width: 820px; margin: 0 auto; background: #0f172a; border: 1px solid #1e293b; border-radius: 14px; padding: 24px; }
  h1 { color: #34d399; margin-top: 0; font-size: 22px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin: 16px 0; }
  .box { background: #111c33; border: 1px solid #1e293b; border-radius: 10px; padding: 14px; }
  .ar { direction: rtl; text-align: right; font-family: 'Segoe UI', Tahoma, sans-serif; }
  a.btn { display: inline-block; margin-top: 8px; padding: 10px 14px; border-radius: 8px; background: #059669; color: #fff; text-decoration: none; font-weight: 600; }
  .warn { margin-top: 16px; padding: 12px; border-radius: 8px; background: #451a03; border: 1px solid #b45309; color: #fde68a; font-size: 13px; }
  code { background: #020617; padding: 2px 6px; border-radius: 4px; font-size: 12px; }
</style>
</head>
<body>
<div class="card">
  <h1>VIARA Medical Imaging Media (IHE PDI)</h1>
  <p>Volume: <code>${params.volumeLabel}</code> · Disc <strong>${params.discNumber} of ${params.totalDiscs}</strong> · Reference: <code>${params.orderNumber || 'N/A'}</code> · DICOM Objects: <strong>${params.objectCount}</strong></p>
  <div class="grid">
    <div class="box">
      <h3>English — How to Open</h3>
      <p>Contains standard DICOM Part 10 objects + root <code>DICOMDIR</code>.</p>
      ${params.includePortableViewer ? '<p><a class="btn" href="VIEWER/index.html">Open Offline Portable Viewer</a></p><p style="font-size:12px;color:#94a3b8">Windows users can also launch <code>VIEWER\\VIARA_Portable_Viewer.exe</code> directly (no install required).</p>' : '<p>Import root <code>DICOMDIR</code> into any DICOM viewer.</p>'}
      ${params.includePdfReport ? '<p><a class="btn" style="background:#2563eb" href="REPORT/FINAL_REPORT.pdf">Open Finalized PDF Report</a></p>' : ''}
    </div>
    <div class="box ar">
      <h3>العربية — كيفية فتح الصور</h3>
      <p>يحتوي القرص على صور أشعة قياسية بصيغة DICOM مع فهرس <code>DICOMDIR</code>.</p>
      ${params.includePortableViewer ? '<p><a class="btn" href="VIEWER/index.html">فتح العارض المحمول بدون إنترنت</a></p><p style="font-size:12px;color:#94a3b8">على ويندوز يمكنك تشغيل <code>VIEWER\\VIARA_Portable_Viewer.exe</code> مباشرة بدون تثبيت.</p>' : '<p>استورد ملف <code>DICOMDIR</code> في أي عارض DICOM معتمد.</p>'}
      ${params.includePdfReport ? '<p><a class="btn" style="background:#2563eb" href="REPORT/FINAL_REPORT.pdf">فتح التقرير الطبي المعتمد PDF</a></p>' : ''}
    </div>
  </div>
  <div class="warn">
    <strong>Notice / تنبيه:</strong> VIARA Portable Viewer is an engineering staging build (NOT FOR PRIMARY CLINICAL DIAGNOSIS). No network connection, login, or autorun is used. Manifest SHA-256: <code>${params.manifestSha256}</code>
  </div>
</div>
</body>
</html>
`;
}

/**
 * Packages a single authorized disc/USB/folder volume with conformant DICOM File-set,
 * validated binary DICOMDIR, bilingual README/INDEX.HTM, optional finalized PDF report,
 * optional offline VIARA Portable Viewer, and immutable VIARA_MEDIA_MANIFEST.json.
 */
export function packageMediaVolume(params: {
  outputRootDir: string;
  jobId: string;
  examId: string;
  orderNumber: string;
  discNumber: number;
  totalDiscs: number;
  objects: MediaSourceFile[];
  deidentifyForTeaching?: boolean;
  pdfReportPath?: string | null;
  portableViewerSourceDir?: string | null;
}): PackagedMediaVolume {
  fs.mkdirSync(params.outputRootDir, { recursive: true });
  const volumeLabel = buildPrivacyPreservingVolumeLabel(params.discNumber, params.totalDiscs, params.jobId);
  const deidTag = params.jobId.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);

  // Assign conformant PS3.10 / IHE PDI 8-char File-set IDs: DICOM/ST000001/SE000001/IM000001
  const studyIndexMap = new Map<string, string>();
  const seriesIndexMap = new Map<string, string>();
  let nextStudy = 1;
  let nextSeries = 1;
  let nextImage = 1;

  const dirEntries: DicomDirSourceEntry[] = [];
  const manifestFiles: Array<{
    relativePath: string;
    role: 'dicom' | 'dicomdir' | 'report' | 'readme';
    studyInstanceUid?: string;
    seriesInstanceUid?: string;
    sopInstanceUid?: string;
    transferSyntaxUid?: string;
    sizeBytes: number;
    sha256: string;
  }> = [];

  let totalBytes = 0;

  if (params.objects.length > MAX_VOLUME_DICOM_OBJECTS) {
    throw new Error(`DICOM volume exceeds per-export safety limit (${MAX_VOLUME_DICOM_OBJECTS} objects)`);
  }

  for (const obj of params.objects) {
    const stat = fs.statSync(obj.localPath);
    if (stat.size <= 132 || stat.size > MAX_SINGLE_DICOM_BYTES) {
      throw new Error(`Invalid or oversized DICOM object (${stat.size} bytes): ${obj.sopInstanceUid}`);
    }
    let rawBuf: Buffer = fs.readFileSync(obj.localPath);
    if (params.deidentifyForTeaching) {
      rawBuf = Buffer.from(deidentifyDicomBuffer(rawBuf, deidTag));
    }
    const meta = parseDicomPart10Metadata(rawBuf);
    if (!meta.sopInstanceUid || !meta.studyInstanceUid || !meta.seriesInstanceUid) {
      throw new Error(`Malformed DICOM object missing mandatory Study/Series/SOP UIDs: ${obj.sopInstanceUid}`);
    }

    const studyKey = meta.studyInstanceUid || obj.studyInstanceUid;
    if (!studyIndexMap.has(studyKey)) {
      studyIndexMap.set(studyKey, `ST${String(nextStudy++).padStart(6, '0')}`);
    }
    const seriesKey = `${studyKey}::${meta.seriesInstanceUid || obj.seriesInstanceUid}`;
    if (!seriesIndexMap.has(seriesKey)) {
      seriesIndexMap.set(seriesKey, `SE${String(nextSeries++).padStart(6, '0')}`);
    }

    const stFolder = studyIndexMap.get(studyKey)!;
    const seFolder = seriesIndexMap.get(seriesKey)!;
    const imFile = `IM${String(nextImage++).padStart(6, '0')}`;
    const fileIdParts = ['DICOM', stFolder, seFolder, imFile];
    const destPath = path.join(params.outputRootDir, ...fileIdParts);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, rawBuf);

    const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
    totalBytes += rawBuf.length;

    dirEntries.push({
      sourcePath: destPath,
      fileIdParts,
      sha256,
      sizeBytes: rawBuf.length,
      metadata: meta
    });

    manifestFiles.push({
      relativePath: fileIdParts.join('/'),
      role: 'dicom',
      studyInstanceUid: meta.studyInstanceUid,
      seriesInstanceUid: meta.seriesInstanceUid,
      sopInstanceUid: meta.sopInstanceUid,
      transferSyntaxUid: meta.transferSyntaxUid,
      sizeBytes: rawBuf.length,
      sha256
    });
  }

  // Generate and write binary DICOMDIR at media root
  const dicomDirBuf = buildDicomDirBuffer(dirEntries, volumeLabel);
  const dicomDirPath = path.join(params.outputRootDir, 'DICOMDIR');
  fs.writeFileSync(dicomDirPath, dicomDirBuf);
  totalBytes += dicomDirBuf.length;
  manifestFiles.push({
    relativePath: 'DICOMDIR',
    role: 'dicomdir',
    sizeBytes: dicomDirBuf.length,
    sha256: crypto.createHash('sha256').update(dicomDirBuf).digest('hex')
  });

  // Immediately self-validate DICOMDIR against disk
  const dicomDirValidation = validateDicomDirFile(params.outputRootDir);
  if (!dicomDirValidation.valid) {
    throw new Error(`DICOMDIR self-validation failed: ${dicomDirValidation.errors.join('; ')}`);
  }

  // Optional Finalized PDF report
  let includePdfReport = false;
  if (params.pdfReportPath && fs.existsSync(params.pdfReportPath)) {
    const reportDir = path.join(params.outputRootDir, 'REPORT');
    fs.mkdirSync(reportDir, { recursive: true });
    const dstPdf = path.join(reportDir, 'FINAL_REPORT.pdf');
    fs.copyFileSync(params.pdfReportPath, dstPdf);
    const pdfSize = fs.statSync(dstPdf).size;
    totalBytes += pdfSize;
    includePdfReport = true;
    manifestFiles.push({
      relativePath: 'REPORT/FINAL_REPORT.pdf',
      role: 'report',
      sizeBytes: pdfSize,
      sha256: sha256File(dstPdf)
    });
  }

  // Optional Offline Portable Viewer
  let includePortableViewer = false;
  if (params.portableViewerSourceDir && fs.existsSync(params.portableViewerSourceDir)) {
    const viewerDst = path.join(params.outputRootDir, 'VIEWER');
    totalBytes += copyDirRecursive(params.portableViewerSourceDir, viewerDst);
    includePortableViewer = true;
  }

  // Bilingual README_START_HERE.txt
  const readmeText = buildBilingualReadme({
    volumeLabel,
    discNumber: params.discNumber,
    totalDiscs: params.totalDiscs,
    orderNumber: params.orderNumber,
    objectCount: dirEntries.length,
    includePdfReport,
    includePortableViewer,
    deidentified: Boolean(params.deidentifyForTeaching)
  });
  const readmePath = path.join(params.outputRootDir, 'README_START_HERE.txt');
  fs.writeFileSync(readmePath, readmeText, 'utf8');
  const readmeSize = fs.statSync(readmePath).size;
  totalBytes += readmeSize;
  manifestFiles.push({
    relativePath: 'README_START_HERE.txt',
    role: 'readme',
    sizeBytes: readmeSize,
    sha256: sha256File(readmePath)
  });

  // Build immutable VIARA_MEDIA_MANIFEST.json (contains ZERO session tokens, URLs, or PACS credentials)
  const manifestObj = {
    schemaVersion: '1.0',
    profileTarget: 'IHE PDI (Portable Data for Imaging) / DICOM PS3.10-PS3.12',
    createdAtUtc: new Date().toISOString(),
    jobId: params.jobId,
    examId: params.examId,
    orderNumber: params.deidentifyForTeaching ? `TCH-${deidTag}` : params.orderNumber,
    volumeLabel,
    discNumber: params.discNumber,
    totalDiscs: params.totalDiscs,
    deidentifiedForTeaching: Boolean(params.deidentifyForTeaching),
    deidentificationProfile: params.deidentifyForTeaching
      ? 'BASIC_TAG_PRIVATE_UID_SCRUB_NOT_CERTIFIED_FULL_ANONYMIZATION_VISUAL_PIXEL_REVIEW_REQUIRED'
      : 'NONE_IDENTIFIABLE_CLINICAL_EXPORT',
    includePdfReport,
    includePortableViewer,
    objectCount: dirEntries.length,
    patientIdsPresent: [...new Set(dirEntries.map((d) => d.metadata.patientId))],
    studyInstanceUids: [...new Set(dirEntries.map((d) => d.metadata.studyInstanceUid))],
    files: manifestFiles
  };

  const manifestJson = JSON.stringify(manifestObj, null, 2) + '\n';
  const manifestSha256 = crypto.createHash('sha256').update(manifestJson).digest('hex');
  const manifestPath = path.join(params.outputRootDir, 'VIARA_MEDIA_MANIFEST.json');
  fs.writeFileSync(manifestPath, manifestJson, 'utf8');
  totalBytes += Buffer.byteLength(manifestJson, 'utf8');

  // Bilingual INDEX.HTM
  const indexHtml = buildBilingualIndexHtml({
    volumeLabel,
    discNumber: params.discNumber,
    totalDiscs: params.totalDiscs,
    orderNumber: params.deidentifyForTeaching ? `TCH-${deidTag}` : params.orderNumber,
    objectCount: dirEntries.length,
    includePdfReport,
    includePortableViewer,
    manifestSha256
  });
  const indexPath = path.join(params.outputRootDir, 'INDEX.HTM');
  fs.writeFileSync(indexPath, indexHtml, 'utf8');
  totalBytes += Buffer.byteLength(indexHtml, 'utf8');

  return {
    discNumber: params.discNumber,
    totalDiscs: params.totalDiscs,
    volumeLabel,
    rootDir: params.outputRootDir,
    dicomDirPath,
    manifestPath,
    objectCount: dirEntries.length,
    totalBytes,
    manifestSha256,
    dicomDirValidation
  };
}

/**
 * Post-burn / post-ISO-mount / post-USB / post-folder Read-Back Verifier.
 * Reads directly from the actual target volume and validates:
 * - DICOMDIR presence & referential integrity
 * - File counts & exact SHA-256 against prepared manifest
 * - Patient & study identity consistency
 * - Optional PDF report & Portable Viewer presence
 * - Zero leaked JWT tokens, credentials, or PACS URLs
 */
export function verifyExportedMediaRoot(
  targetRootDir: string,
  expectedManifestPath?: string
): ReadBackVerificationReport {
  const errors: string[] = [];
  const missingFiles: string[] = [];
  const sha256Mismatches: string[] = [];

  const manifestPath = expectedManifestPath || path.join(targetRootDir, 'VIARA_MEDIA_MANIFEST.json');
  if (!fs.existsSync(manifestPath)) {
    return {
      verified: false,
      checkedAtUtc: new Date().toISOString(),
      targetRoot: targetRootDir,
      discNumber: 1,
      totalDiscs: 1,
      expectedObjectCount: 0,
      verifiedObjectCount: 0,
      sha256Mismatches: [],
      missingFiles: ['VIARA_MEDIA_MANIFEST.json'],
      dicomDirValid: false,
      dicomDirErrors: ['Manifest missing'],
      reportPdfPresent: null,
      portableViewerPresent: null,
      secretLeakCheckPassed: false,
      patientIdentityConsistent: false,
      errors: ['VIARA_MEDIA_MANIFEST.json missing on target media']
    };
  }

  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw);

  // 1. Validate DICOMDIR on actual read-back target
  const dicomDirVal = validateDicomDirFile(targetRootDir);
  if (!dicomDirVal.valid) {
    errors.push(...dicomDirVal.errors.map((e) => `DICOMDIR: ${e}`));
  }

  // 2. Verify every manifest file exists & exact SHA-256 matches
  let verifiedObjectCount = 0;
  const seenPatientIds = new Set<string>();
  const dicomFiles = (manifest.files || []).filter((f: { role: string }) => f.role === 'dicom');

  for (const item of (manifest.files || [])) {
    const fullPath = path.join(targetRootDir, ...String(item.relativePath).split('/'));
    if (!fs.existsSync(fullPath)) {
      missingFiles.push(item.relativePath);
      errors.push(`Missing file on media: ${item.relativePath}`);
      continue;
    }
    const actualHash = sha256File(fullPath);
    if (actualHash !== item.sha256) {
      sha256Mismatches.push(item.relativePath);
      errors.push(`SHA-256 mismatch on ${item.relativePath}: expected=${item.sha256} actual=${actualHash}`);
      continue;
    }
    if (item.role === 'dicom') {
      verifiedObjectCount += 1;
      try {
        const meta = parseDicomPart10Metadata(fs.readFileSync(fullPath));
        seenPatientIds.add(meta.patientId);
      } catch (err) {
        errors.push(`Unreadable DICOM on read-back ${item.relativePath}: ${(err as Error).message}`);
      }
    }
  }

  if (verifiedObjectCount !== dicomFiles.length || dicomDirVal.referencedFilesVerified !== dicomFiles.length) {
    errors.push(`Object count mismatch: manifest=${dicomFiles.length}, hashed=${verifiedObjectCount}, dicomdir=${dicomDirVal.referencedFilesVerified}`);
  }

  // 3. Single-patient identity consistency check
  const patientIdentityConsistent = seenPatientIds.size === 1;
  if (!patientIdentityConsistent) {
    errors.push(`Patient identity inconsistency across media files: found ${seenPatientIds.size} distinct PatientIDs`);
  }

  // 4. Optional PDF report & Portable Viewer presence
  const reportPdfPresent = manifest.includePdfReport
    ? fs.existsSync(path.join(targetRootDir, 'REPORT', 'FINAL_REPORT.pdf'))
    : null;
  if (manifest.includePdfReport && !reportPdfPresent) {
    errors.push('Expected finalized REPORT/FINAL_REPORT.pdf missing on target media');
  }
  const portableViewerPresent = manifest.includePortableViewer
    ? fs.existsSync(path.join(targetRootDir, 'VIEWER', 'index.html'))
    : null;
  if (manifest.includePortableViewer && !portableViewerPresent) {
    errors.push('Expected VIEWER/index.html missing on target media');
  }

  // 5. Secret / credential / token / internal URL leak check
  let secretLeakCheckPassed = true;
  const leakPattern = /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|Authorization:|orthanc|Bearer\s+[A-Za-z0-9._-]{16,}|viara\.tail|\/api\/pacs\//i;
  for (const checkRel of ['VIARA_MEDIA_MANIFEST.json', 'README_START_HERE.txt', 'INDEX.HTM']) {
    const p = path.join(targetRootDir, checkRel);
    if (fs.existsSync(p) && leakPattern.test(fs.readFileSync(p, 'utf8'))) {
      secretLeakCheckPassed = false;
      errors.push(`Sensitive token/URL/credential pattern detected in exported ${checkRel}`);
    }
  }

  return {
    verified: errors.length === 0,
    checkedAtUtc: new Date().toISOString(),
    targetRoot: targetRootDir,
    discNumber: Number(manifest.discNumber || 1),
    totalDiscs: Number(manifest.totalDiscs || 1),
    expectedObjectCount: dicomFiles.length,
    verifiedObjectCount,
    sha256Mismatches,
    missingFiles,
    dicomDirValid: dicomDirVal.valid,
    dicomDirErrors: dicomDirVal.errors,
    reportPdfPresent,
    portableViewerPresent,
    secretLeakCheckPassed,
    patientIdentityConsistent,
    errors
  };
}
