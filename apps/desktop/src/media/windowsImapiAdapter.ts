import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BurnProgressEvent,
  DiscBurner,
  DiscBurnResult,
  IsoCreationResult,
  OpticalDriveInfo
} from './discBurner';

export function resolveWindowsImapiHelperPath(explicitPath?: string): string {
  const candidates = [
    explicitPath,
    process.env.VIARA_IMAPI_HELPER_PATH,
    path.join(process.resourcesPath || '', 'native', 'ViaraDiscBurner.exe'),
    path.resolve(__dirname, '../../native/win-imapi/ViaraDiscBurner.exe'),
    path.resolve(__dirname, '../../../native/win-imapi/ViaraDiscBurner.exe')
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || path.resolve(__dirname, '../../native/win-imapi/ViaraDiscBurner.exe');
}

interface HelperRawDrive {
  uniqueId: string;
  driveLetter: string;
  vendorId: string;
  productId: string;
  displayName: string;
  supportsWrite: boolean;
  mediaLoaded: boolean;
  mediaType: string;
  mediaBlank: boolean;
  mediaWritable: boolean;
  freeBytes: number;
  totalBytes: number;
  supportedWriteSpeedsSectorsPerSec?: number[];
}

function mapRawDrive(d: HelperRawDrive): OpticalDriveInfo {
  return {
    id: d.uniqueId,
    driveLetterOrDevice: d.driveLetter || '',
    vendorId: d.vendorId || '',
    productId: d.productId || '',
    displayName: d.displayName || d.uniqueId,
    supportsWrite: Boolean(d.supportsWrite),
    mediaLoaded: Boolean(d.mediaLoaded),
    mediaType: d.mediaType || 'NONE',
    mediaBlank: Boolean(d.mediaBlank),
    mediaWritable: Boolean(d.mediaWritable),
    freeBytes: Number(d.freeBytes || 0),
    totalBytes: Number(d.totalBytes || 0),
    supportedWriteSpeeds: Array.isArray(d.supportedWriteSpeedsSectorsPerSec)
      ? d.supportedWriteSpeedsSectorsPerSec.map(Number).filter((n) => n > 0)
      : [],
    platform: 'win32'
  };
}

export class WindowsImapiDiscBurner implements DiscBurner {
  public readonly platform = 'win32' as const;
  private readonly helperExePath: string;
  private activeChild: ChildProcess | null = null;

  constructor(helperExePath?: string) {
    this.helperExePath = resolveWindowsImapiHelperPath(helperExePath);
  }

  private runHelper<T>(
    args: string[],
    onProgress?: (ev: BurnProgressEvent) => void
  ): Promise<T> {
    if (!fs.existsSync(this.helperExePath)) {
      return Promise.reject(new Error(`Windows IMAPI 2.0 helper executable not found at ${this.helperExePath}`));
    }
    return new Promise<T>((resolve, reject) => {
      // Fixed argument array, shell: false — zero command injection surface
      const child = spawn(this.helperExePath, args, {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      this.activeChild = child;

      let stdoutBuf = '';
      let stderrBuf = '';
      let finalPayload: Record<string, unknown> | null = null;

      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            if (parsed.event === 'progress' && onProgress) {
              onProgress({
                stage: String(parsed.stage || 'BURNING'),
                percent: Number(parsed.percent || 0),
                message: String(parsed.message || '')
              });
            } else {
              finalPayload = parsed;
            }
          } catch {
            // ignore non-JSON diagnostic lines
          }
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        this.activeChild = null;
        reject(err);
      });

      child.on('close', (code) => {
        this.activeChild = null;
        if (stdoutBuf.trim()) {
          try {
            finalPayload = JSON.parse(stdoutBuf.trim()) as Record<string, unknown>;
          } catch { /* ignore */ }
        }
        if (finalPayload && finalPayload.ok === true) {
          resolve(finalPayload as T);
          return;
        }
        const errCode = String(finalPayload?.code || `EXIT_${code}`);
        const errMsg = String(finalPayload?.error || stderrBuf.trim() || `IMAPI helper exited with code ${code}`);
        const err = new Error(errMsg) as Error & { code?: string };
        err.code = errCode;
        reject(err);
      });
    });
  }

  public async listRecorders(): Promise<{ supported: boolean; drives: OpticalDriveInfo[]; warning?: string }> {
    const res = await this.runHelper<{ ok: true; imapiSupported: boolean; drives: HelperRawDrive[] }>(['list-drives']);
    const drives = (res.drives || []).map(mapRawDrive);
    return {
      supported: Boolean(res.imapiSupported),
      drives,
      warning: drives.length === 0 ? 'No optical disc recorder detected on this Windows system.' : undefined
    };
  }

  public async getMediaInfo(driveId: string): Promise<OpticalDriveInfo> {
    if (!driveId || driveId.length > 260) throw new Error('Invalid Windows IMAPI recorder identifier');
    const res = await this.runHelper<{ ok: true; drive: HelperRawDrive }>(['media-info', driveId]);
    return mapRawDrive(res.drive);
  }

  public async createIsoImage(params: {
    sourceDir: string;
    outputIsoPath: string;
    volumeLabel: string;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<IsoCreationResult> {
    const res = await this.runHelper<{
      ok: true;
      isoPath: string;
      volumeLabel: string;
      sizeBytes: number;
      sha256: string;
    }>(
      ['create-iso', path.resolve(params.sourceDir), path.resolve(params.outputIsoPath), params.volumeLabel],
      params.onProgress
    );
    return {
      isoPath: res.isoPath,
      volumeLabel: res.volumeLabel,
      sizeBytes: Number(res.sizeBytes),
      sha256: res.sha256
    };
  }

  public async burnDirectory(params: {
    driveId: string;
    sourceDir: string;
    volumeLabel: string;
    writeSpeed?: number;
    finalize?: boolean;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<DiscBurnResult> {
    const res = await this.runHelper<{ ok: true; uniqueId: string; finalized: boolean }>(
      [
        'burn-dir',
        params.driveId,
        path.resolve(params.sourceDir),
        params.volumeLabel,
        String(Math.max(0, Math.floor(params.writeSpeed || 0))),
        params.finalize === false ? 'false' : 'true'
      ],
      params.onProgress
    );
    const info = await this.getMediaInfo(params.driveId).catch(() => null);
    return {
      driveId: res.uniqueId,
      finalized: Boolean(res.finalized),
      driveMountOrLetter: info?.driveLetterOrDevice || undefined
    };
  }

  public async burnIso(params: {
    driveId: string;
    isoPath: string;
    writeSpeed?: number;
    finalize?: boolean;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<DiscBurnResult> {
    const res = await this.runHelper<{ ok: true; uniqueId: string; finalized: boolean }>(
      [
        'burn-iso',
        params.driveId,
        path.resolve(params.isoPath),
        String(Math.max(0, Math.floor(params.writeSpeed || 0))),
        params.finalize === false ? 'false' : 'true'
      ],
      params.onProgress
    );
    const info = await this.getMediaInfo(params.driveId).catch(() => null);
    return {
      driveId: res.uniqueId,
      finalized: Boolean(res.finalized),
      driveMountOrLetter: info?.driveLetterOrDevice || undefined
    };
  }

  public async ejectRecorder(driveId: string): Promise<void> {
    await this.runHelper(['eject', driveId]);
  }

  public cancelActiveOperation(): void {
    if (!this.activeChild) return;
    try {
      this.activeChild.stdin?.write('CANCEL\n');
    } catch { /* ignore */ }
  }
}
