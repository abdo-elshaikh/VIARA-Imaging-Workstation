import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DiscBurner } from './discBurner';
import {
  packageMediaVolume,
  planMediaVolumes,
  verifyExportedMediaRoot,
  type MediaSourceFile,
  type OpticalMediaType,
  type ReadBackVerificationReport
} from './mediaPackager';

export type BurnJobStatus =
  | 'CREATED'
  | 'AUTHORIZING'
  | 'DOWNLOADING'
  | 'VALIDATING'
  | 'PREPARING_MEDIA'
  | 'READY_TO_BURN'
  | 'BURNING'
  | 'FINALIZING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'VERIFICATION_FAILED'
  | 'MEDIA_REQUIRED';

export interface MediaBurnJobRecord {
  localJobId: string;
  backendJobId?: string;
  manifestSha256?: string;
  patientId?: string;
  examId: string;
  orderNumber: string;
  targetMode: 'disc' | 'iso' | 'usb' | 'folder';
  mediaType: OpticalMediaType;
  driveId?: string;
  outputPath?: string;
  copiesRequested: number;
  copiesCompleted: number;
  discCount: number;
  currentDisc: number;
  includePortableViewer: boolean;
  includePdfReport: boolean;
  verifyAfterBurn: boolean;
  deidentifyForTeaching: boolean;
  status: BurnJobStatus;
  progressPercent: number;
  bytesDownloaded: number;
  totalBytesExpected: number;
  objectsDownloaded: number;
  totalObjects: number;
  statusMessage: string;
  verificationReports: ReadBackVerificationReport[];
  createdIsoPaths: string[];
  errorCode?: string;
  errorMessage?: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  completedAtUtc?: string;
}

export interface ExecuteMediaExportParams {
  serverOrigin: string;
  authBearerToken: string;
  examId: string;
  patientId?: string;
  studyInstanceUids?: string[];
  selectedSeriesUids?: string[];
  mediaType: OpticalMediaType;
  targetMode: 'disc' | 'iso' | 'usb' | 'folder';
  driveId?: string;
  writeSpeed?: number;
  outputPath?: string;
  copies?: number;
  includePortableViewer?: boolean;
  includePdfReport?: boolean;
  verifyAfterBurn?: boolean;
  deidentifyForTeaching?: boolean;
  confirmIdentifiablePhi?: boolean;
  portableViewerSourceDir?: string | null;
  parentJobId?: string | null;
}

export class BurnJobManager {
  private readonly stateFilePath: string;
  private readonly stagingBaseDir: string;
  private readonly burner: DiscBurner;
  private readonly jobs = new Map<string, MediaBurnJobRecord>();
  private readonly lockedDrives = new Set<string>();
  private readonly activeAbortControllers = new Map<string, AbortController>();
  private readonly listeners = new Set<(job: MediaBurnJobRecord) => void>();

  constructor(params: { stateDir: string; burner: DiscBurner }) {
    this.burner = params.burner;
    fs.mkdirSync(params.stateDir, { recursive: true, mode: 0o700 });
    this.stateFilePath = path.join(params.stateDir, 'media-burn-jobs.json');
    this.stagingBaseDir = path.join(params.stateDir, 'staging');
    fs.mkdirSync(this.stagingBaseDir, { recursive: true, mode: 0o700 });
    this.loadPersistedJobs();
    this.recoverFromCrashOrRestart();
  }

  /**
   * Startup recovery: removes any orphaned temporary staging directories containing PHI left behind
   * by an unexpected process crash/restart, and transitions interrupted non-terminal jobs to FAILED.
   */
  public recoverFromCrashOrRestart(): { removedStagingDirs: number; interruptedJobsMarkedFailed: number } {
    let removedStagingDirs = 0;
    let interruptedJobsMarkedFailed = 0;
    try {
      if (fs.existsSync(this.stagingBaseDir)) {
        for (const entry of fs.readdirSync(this.stagingBaseDir, { withFileTypes: true })) {
          const full = path.join(this.stagingBaseDir, entry.name);
          fs.rmSync(full, { recursive: true, force: true });
          removedStagingDirs += 1;
        }
      }
    } catch {
      // Best-effort cleanup
    }
    const terminal = new Set<BurnJobStatus>(['COMPLETED', 'FAILED', 'CANCELLED', 'VERIFICATION_FAILED', 'MEDIA_REQUIRED']);
    for (const job of this.jobs.values()) {
      if (!terminal.has(job.status) && !this.activeAbortControllers.has(job.localJobId)) {
        job.status = 'FAILED';
        job.errorCode = 'INTERRUPTED_BY_RESTART';
        job.errorMessage = 'Export job was interrupted by application restart; temporary staging files were wiped';
        job.statusMessage = job.errorMessage;
        job.updatedAtUtc = new Date().toISOString();
        interruptedJobsMarkedFailed += 1;
      }
    }
    if (interruptedJobsMarkedFailed > 0) {
      this.persistJobs();
    }
    return { removedStagingDirs, interruptedJobsMarkedFailed };
  }

  /**
   * Aborts any active export jobs belonging to a different patient (or all active jobs when patientId is null/logout).
   */
  public cancelActiveJobsOnPatientChange(activePatientId: string | null): number {
    let cancelled = 0;
    for (const [localJobId] of this.activeAbortControllers.entries()) {
      const job = this.jobs.get(localJobId);
      if (!job) continue;
      if (!activePatientId || (job.patientId && String(job.patientId) !== String(activePatientId))) {
        if (this.cancelJob(localJobId)) cancelled += 1;
      }
    }
    return cancelled;
  }

  public onJobUpdated(cb: (job: MediaBurnJobRecord) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public listJobs(): MediaBurnJobRecord[] {
    return [...this.jobs.values()].sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc));
  }

  public getJob(localJobId: string): MediaBurnJobRecord | null {
    return this.jobs.get(localJobId) || null;
  }

  public isDriveLocked(driveId: string): boolean {
    return this.lockedDrives.has(driveId);
  }

  private loadPersistedJobs(): void {
    try {
      if (!fs.existsSync(this.stateFilePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(0, 100)) {
          if (item && typeof item.localJobId === 'string') {
            this.jobs.set(item.localJobId, item as MediaBurnJobRecord);
          }
        }
      }
    } catch {
      // Ignore corrupted state file cleanly
    }
  }

  private persistJobs(): void {
    try {
      const list = this.listJobs().slice(0, 100);
      fs.writeFileSync(this.stateFilePath, JSON.stringify(list, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Never crash burn pipeline over state file write error
    }
  }

  private emit(job: MediaBurnJobRecord): void {
    job.updatedAtUtc = new Date().toISOString();
    this.persistJobs();
    for (const cb of this.listeners) {
      try { cb({ ...job }); } catch { /* ignore */ }
    }
  }

  private async syncStatusToBackend(
    serverOrigin: string,
    token: string,
    job: MediaBurnJobRecord,
    verificationResult?: 'PENDING' | 'VERIFIED' | 'FAILED' | 'SKIPPED'
  ): Promise<void> {
    if (!job.backendJobId) return;
    try {
      await fetch(`${serverOrigin}/api/pacs/media-exports/${encodeURIComponent(job.backendJobId)}/status`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          status: job.status,
          verificationResult: verificationResult || (job.status === 'COMPLETED' ? 'VERIFIED' : job.status === 'VERIFICATION_FAILED' ? 'FAILED' : 'PENDING'),
          verificationDetail: {
            manifestSha256: job.manifestSha256 || null,
            discCount: job.discCount,
            reports: job.verificationReports.map((r) => ({
              discNumber: r.discNumber,
              verified: r.verified,
              verifiedObjectCount: r.verifiedObjectCount,
              dicomDirValid: r.dicomDirValid,
              patientIdentityConsistent: r.patientIdentityConsistent,
              secretLeakCheckPassed: r.secretLeakCheckPassed
            }))
          },
          copiesCompleted: job.copiesCompleted,
          discCount: job.discCount,
          errorCode: job.errorCode || null,
          errorMessage: job.errorMessage || null
        })
      });
    } catch {
      // Best-effort status telemetry; failure must not leak sensitive data
    }
  }

  public cancelJob(localJobId: string): boolean {
    const job = this.jobs.get(localJobId);
    if (!job) return false;
    const ctrl = this.activeAbortControllers.get(localJobId);
    if (ctrl) ctrl.abort();
    if (job.status === 'BURNING' || job.status === 'PREPARING_MEDIA') {
      this.burner.cancelActiveOperation();
    }
    job.status = 'CANCELLED';
    job.statusMessage = 'Export job cancelled by user';
    this.emit(job);
    return true;
  }

  private cleanupStagingDir(dirPath: string): void {
    try {
      if (dirPath && dirPath.startsWith(this.stagingBaseDir) && fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup race
    }
  }

  /**
   * Executes the full end-to-end authorized medical media export pipeline.
   * Never automatically retries physical optical writes without user confirmation.
   */
  public async executeExportJob(params: ExecuteMediaExportParams): Promise<MediaBurnJobRecord> {
    const localJobId = crypto.randomUUID();
    const job: MediaBurnJobRecord = {
      localJobId,
      patientId: params.patientId,
      examId: params.examId,
      orderNumber: '',
      targetMode: params.targetMode,
      mediaType: params.mediaType,
      driveId: params.driveId,
      outputPath: params.outputPath,
      copiesRequested: Math.max(1, Math.min(10, params.copies || 1)),
      copiesCompleted: 0,
      discCount: 1,
      currentDisc: 1,
      includePortableViewer: params.includePortableViewer !== false,
      includePdfReport: Boolean(params.includePdfReport),
      verifyAfterBurn: params.verifyAfterBurn !== false,
      deidentifyForTeaching: Boolean(params.deidentifyForTeaching),
      status: 'CREATED',
      progressPercent: 0,
      bytesDownloaded: 0,
      totalBytesExpected: 0,
      objectsDownloaded: 0,
      totalObjects: 0,
      statusMessage: 'Initializing medical media export job',
      verificationReports: [],
      createdIsoPaths: [],
      createdAtUtc: new Date().toISOString(),
      updatedAtUtc: new Date().toISOString()
    };

    this.jobs.set(localJobId, job);
    const abortCtrl = new AbortController();
    this.activeAbortControllers.set(localJobId, abortCtrl);
    this.emit(job);

    if (params.targetMode === 'disc') {
      if (!params.driveId) {
        job.status = 'MEDIA_REQUIRED';
        job.errorCode = 'NO_DRIVE_SELECTED';
        job.errorMessage = 'No optical recorder selected';
        job.statusMessage = job.errorMessage;
        this.emit(job);
        this.activeAbortControllers.delete(localJobId);
        return job;
      }
      if (this.lockedDrives.has(params.driveId)) {
        job.status = 'FAILED';
        job.errorCode = 'DRIVE_BUSY';
        job.errorMessage = `Optical recorder ${params.driveId} is currently locked by another active burn job`;
        job.statusMessage = job.errorMessage;
        this.emit(job);
        this.activeAbortControllers.delete(localJobId);
        return job;
      }
      this.lockedDrives.add(params.driveId);
    }

    const jobStageDir = path.join(this.stagingBaseDir, `job-${localJobId}`);
    fs.mkdirSync(jobStageDir, { recursive: true, mode: 0o700 });

    try {
      // 1. AUTHORIZING against VIARA Backend contract
      job.status = 'AUTHORIZING';
      job.statusMessage = 'Authorizing medical media export manifest with VIARA RIS';
      this.emit(job);

      const authRes = await fetch(`${params.serverOrigin}/api/pacs/media-exports/authorize`, {
        method: 'POST',
        signal: abortCtrl.signal,
        headers: {
          Authorization: `Bearer ${params.authBearerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          examId: params.examId,
          studyInstanceUids: params.studyInstanceUids,
          selectedSeriesUids: params.selectedSeriesUids,
          mediaType: params.mediaType,
          targetMode: params.targetMode,
          copies: job.copiesRequested,
          includePortableViewer: job.includePortableViewer,
          includePdfReport: job.includePdfReport,
          verifyAfterBurn: job.verifyAfterBurn,
          deidentifyForTeaching: job.deidentifyForTeaching,
          confirmIdentifiablePhi: Boolean(params.confirmIdentifiablePhi),
          parentJobId: params.parentJobId || null
        })
      });

      const authJson = await authRes.json().catch(() => ({})) as Record<string, unknown>;
      if (!authRes.ok || !authJson.jobId || !authJson.manifest) {
        throw Object.assign(
          new Error(String(authJson.message || authJson.error || `Authorization failed (HTTP ${authRes.status})`)),
          { code: String(authJson.code || `HTTP_${authRes.status}`) }
        );
      }

      const manifest = authJson.manifest as {
        orderNumber?: string;
        patientIdentity?: { patientId?: string };
        objectCount: number;
        estimatedBytes: number;
        objects: Array<{ studyInstanceUid: string; seriesInstanceUid: string; sopInstanceUid: string; fileSizeBytes: number }>;
      };
      if (manifest.objects.length > 5000) {
        throw Object.assign(new Error(`Manifest exceeds per-job safety limit (${manifest.objects.length} > 5000)`), { code: 'RESOURCE_LIMIT_EXCEEDED' });
      }
      job.backendJobId = String(authJson.jobId);
      job.manifestSha256 = authJson.manifestSha256 ? String(authJson.manifestSha256) : undefined;
      if (!job.patientId && manifest.patientIdentity?.patientId) {
        job.patientId = String(manifest.patientIdentity.patientId);
      }
      job.orderNumber = String(manifest.orderNumber || '');
      job.totalObjects = manifest.objects.length;
      job.totalBytesExpected = manifest.estimatedBytes || 0;
      this.emit(job);

      // 2. DOWNLOADING authorized DICOM objects through VIARA backend gateway (ZERO Orthanc creds on client!)
      job.status = 'DOWNLOADING';
      job.statusMessage = `Downloading 0/${job.totalObjects} authorized DICOM objects`;
      await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job);
      this.emit(job);

      const rawDir = path.join(jobStageDir, 'raw');
      fs.mkdirSync(rawDir, { recursive: true, mode: 0o700 });
      const downloadedSources: MediaSourceFile[] = [];

      for (let i = 0; i < manifest.objects.length; i++) {
        if (abortCtrl.signal.aborted) throw Object.assign(new Error('Cancelled by user'), { code: 'CANCELLED' });
        const obj = manifest.objects[i];
        const objRes = await fetch(
          `${params.serverOrigin}/api/pacs/media-exports/${encodeURIComponent(job.backendJobId)}/objects/${encodeURIComponent(obj.sopInstanceUid)}`,
          {
            signal: abortCtrl.signal,
            headers: { Authorization: `Bearer ${params.authBearerToken}` }
          }
        );
        if (!objRes.ok) {
          throw Object.assign(new Error(`Failed to download DICOM object ${i + 1}/${manifest.objects.length} (HTTP ${objRes.status})`), { code: 'DOWNLOAD_FAILED' });
        }
        const buf = Buffer.from(await objRes.arrayBuffer());
        const localFile = path.join(rawDir, `obj-${String(i + 1).padStart(6, '0')}.dcm`);
        fs.writeFileSync(localFile, buf, { mode: 0o600 });
        downloadedSources.push({
          studyInstanceUid: obj.studyInstanceUid,
          seriesInstanceUid: obj.seriesInstanceUid,
          sopInstanceUid: obj.sopInstanceUid,
          localPath: localFile,
          sizeBytes: buf.length
        });
        job.objectsDownloaded = i + 1;
        job.bytesDownloaded += buf.length;
        job.progressPercent = Math.round(((i + 1) / manifest.objects.length) * 40);
        job.statusMessage = `Downloaded ${i + 1}/${manifest.objects.length} DICOM objects`;
        this.emit(job);
      }

      // Optional Finalized PDF Report download
      let pdfLocalPath: string | null = null;
      if (job.includePdfReport) {
        const pdfRes = await fetch(
          `${params.serverOrigin}/api/pacs/media-exports/${encodeURIComponent(job.backendJobId)}/report.pdf`,
          {
            signal: abortCtrl.signal,
            headers: { Authorization: `Bearer ${params.authBearerToken}` }
          }
        );
        if (!pdfRes.ok) {
          throw Object.assign(new Error(`Finalized PDF report retrieval failed (HTTP ${pdfRes.status})`), { code: 'REPORT_PDF_FAILED' });
        }
        pdfLocalPath = path.join(jobStageDir, 'FINAL_REPORT.pdf');
        fs.writeFileSync(pdfLocalPath, Buffer.from(await pdfRes.arrayBuffer()), { mode: 0o600 });
      }

      // 3. VALIDATING & Capacity Planning
      job.status = 'VALIDATING';
      job.progressPercent = 45;
      job.statusMessage = 'Validating DICOM integrity and calculating optical/target capacity';
      await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job);
      this.emit(job);

      let actualDriveCapacity: number | null = null;
      if (params.targetMode === 'disc' && params.driveId) {
        const mediaInfo = await this.burner.getMediaInfo(params.driveId);
        if (!mediaInfo.mediaLoaded) {
          throw Object.assign(new Error('Insert a blank writable optical disc into the selected recorder'), { code: 'MEDIA_REQUIRED' });
        }
        if (!mediaInfo.mediaBlank || !mediaInfo.mediaWritable) {
          throw Object.assign(new Error('Loaded optical media is not blank/writable; automatic overwrite is disabled'), { code: 'MEDIA_NOT_WRITABLE' });
        }
        actualDriveCapacity = mediaInfo.freeBytes;
      }

      const plan = planMediaVolumes({
        mediaType: params.mediaType,
        actualDriveCapacityBytes: actualDriveCapacity,
        objects: downloadedSources,
        pdfReportBytes: pdfLocalPath ? fs.statSync(pdfLocalPath).size : 0
      });
      job.discCount = plan.discCount;

      // 4. PREPARING_MEDIA (DICOM File-set + DICOMDIR + Manifest + Bilingual Instructions + Portable Viewer)
      job.status = 'PREPARING_MEDIA';
      job.progressPercent = 55;
      job.statusMessage = `Packaging ${plan.discCount} conformant DICOM PDI volume(s)`;
      await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job);
      this.emit(job);

      for (const discPlan of plan.discs) {
        if (abortCtrl.signal.aborted) throw Object.assign(new Error('Cancelled by user'), { code: 'CANCELLED' });
        job.currentDisc = discPlan.discNumber;

        const targetVolumeDir =
          params.targetMode === 'folder' || params.targetMode === 'usb'
            ? path.join(
                path.resolve(params.outputPath || path.join(os.tmpdir(), 'viara-media-export')),
                plan.discCount > 1 ? `VIARA_DISC_${discPlan.discNumber}_OF_${plan.discCount}` : `VIARA_MEDIA_${job.backendJobId.slice(0, 8).toUpperCase()}`
              )
            : path.join(jobStageDir, `disc-${discPlan.discNumber}`);

        const packaged = packageMediaVolume({
          outputRootDir: targetVolumeDir,
          jobId: job.backendJobId,
          examId: params.examId,
          orderNumber: job.orderNumber,
          discNumber: discPlan.discNumber,
          totalDiscs: plan.discCount,
          objects: discPlan.objects,
          deidentifyForTeaching: job.deidentifyForTeaching,
          pdfReportPath: pdfLocalPath,
          portableViewerSourceDir: job.includePortableViewer ? (params.portableViewerSourceDir || null) : null
        });

        // 5. TARGET EXECUTION (ISO / USB / Folder / Physical Optical Disc)
        if (params.targetMode === 'iso') {
          const baseIsoPath = path.resolve(params.outputPath || path.join(os.tmpdir(), `${packaged.volumeLabel}.iso`));
          const isoPath = plan.discCount > 1
            ? baseIsoPath.replace(/\.iso$/i, `_disc${discPlan.discNumber}of${plan.discCount}.iso`)
            : baseIsoPath;
          const isoRes = await this.burner.createIsoImage({
            sourceDir: packaged.rootDir,
            outputIsoPath: isoPath,
            volumeLabel: packaged.volumeLabel,
            onProgress: (ev) => {
              job.progressPercent = Math.min(85, 55 + Math.round(ev.percent * 0.3));
              job.statusMessage = ev.message;
              this.emit(job);
            }
          });
          job.createdIsoPaths.push(isoRes.isoPath);
        } else if (params.targetMode === 'disc' && params.driveId) {
          job.status = 'BURNING';
          await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job);
          this.emit(job);

          const burnRes = await this.burner.burnDirectory({
            driveId: params.driveId,
            sourceDir: packaged.rootDir,
            volumeLabel: packaged.volumeLabel,
            writeSpeed: params.writeSpeed,
            finalize: true,
            onProgress: (ev) => {
              if (ev.stage === 'FINALIZING') job.status = 'FINALIZING';
              job.progressPercent = Math.min(85, 55 + Math.round(ev.percent * 0.3));
              job.statusMessage = ev.message;
              this.emit(job);
            }
          });

          // 6. VERIFYING (mandatory read-back from actual burned optical drive when verifyAfterBurn is enabled)
          if (job.verifyAfterBurn) {
            job.status = 'VERIFYING';
            job.progressPercent = 90;
            job.statusMessage = 'Performing post-burn read-back verification against immutable manifest';
            await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job);
            this.emit(job);

            if (!burnRes.driveMountOrLetter || !fs.existsSync(burnRes.driveMountOrLetter)) {
              throw Object.assign(new Error('Burned optical drive mount point not readable for post-burn verification'), { code: 'VERIFICATION_FAILED' });
            }
            const ver = verifyExportedMediaRoot(burnRes.driveMountOrLetter, packaged.manifestPath);
            job.verificationReports.push(ver);
            if (!ver.verified) {
              throw Object.assign(new Error(`Read-back verification failed: ${ver.errors.join('; ')}`), { code: 'VERIFICATION_FAILED' });
            }
          }
        }

        // Read-back verification for Folder / USB / Staged ISO tree
        if (params.targetMode !== 'disc' && job.verifyAfterBurn) {
          job.status = 'VERIFYING';
          job.progressPercent = 90;
          job.statusMessage = 'Verifying exported DICOMDIR, SHA-256 hashes, and identity consistency';
          await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job);
          this.emit(job);

          const ver = verifyExportedMediaRoot(packaged.rootDir, packaged.manifestPath);
          job.verificationReports.push(ver);
          if (!ver.verified) {
            throw Object.assign(new Error(`Export verification failed: ${ver.errors.join('; ')}`), { code: 'VERIFICATION_FAILED' });
          }
        }
      }

      // 7. COMPLETED (only after verification passed!)
      job.copiesCompleted = 1;
      job.status = 'COMPLETED';
      job.progressPercent = 100;
      job.completedAtUtc = new Date().toISOString();
      job.statusMessage = 'Medical media export and read-back verification completed';
      await this.syncStatusToBackend(params.serverOrigin, params.authBearerToken, job, job.verifyAfterBurn ? 'VERIFIED' : 'SKIPPED');
      this.emit(job);
      return job;
    } catch (err) {
      const e = err as Error & { code?: string };
      if (abortCtrl.signal.aborted || e.code === 'CANCELLED') {
        job.status = 'CANCELLED';
      } else if (e.code === 'MEDIA_REQUIRED' || e.code === 'MEDIA_NOT_WRITABLE' || e.code === 'MEDIA_NOT_BLANK') {
        job.status = 'MEDIA_REQUIRED';
      } else if (e.code === 'VERIFICATION_FAILED') {
        job.status = 'VERIFICATION_FAILED';
      } else {
        job.status = 'FAILED';
      }
      job.errorCode = e.code || 'EXPORT_ERROR';
      job.errorMessage = e.message;
      job.statusMessage = e.message;
      await this.syncStatusToBackend(
        params.serverOrigin,
        params.authBearerToken,
        job,
        job.status === 'VERIFICATION_FAILED' ? 'FAILED' : 'PENDING'
      );
      this.emit(job);
      return job;
    } finally {
      this.activeAbortControllers.delete(localJobId);
      if (params.driveId) this.lockedDrives.delete(params.driveId);
      // Always clean up temporary staging files containing medical data
      this.cleanupStagingDir(jobStageDir);
    }
  }
}
