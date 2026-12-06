import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BurnProgressEvent,
  DiscBurner,
  DiscBurnResult,
  IsoCreationResult,
  OpticalDriveInfo
} from './discBurner';

/** Strict Linux optical recorder allowlist — NEVER allows /dev/sda, /dev/nvme*, or arbitrary block devices */
const VALID_LINUX_OPTICAL_DEV = /^\/dev\/sr[0-9]{1,2}$/;

export function assertValidLinuxOpticalDevice(devicePath: string): string {
  const clean = String(devicePath || '').trim();
  if (!VALID_LINUX_OPTICAL_DEV.test(clean)) {
    throw new Error(`Rejected non-optical or unsafe Linux device path: "${clean}". Only /dev/sr0..sr99 optical devices are permitted.`);
  }
  return clean;
}

export function sanitizeIsoVolumeLabel(raw: string): string {
  const clean = String(raw || 'VIARA_MEDIA').toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 16);
  return clean || 'VIARA_MEDIA';
}

export class LinuxXorrisoDiscBurner implements DiscBurner {
  public readonly platform = 'linux' as const;
  private activeChild: ChildProcess | null = null;

  private runFixedTool(
    executable: 'xorriso' | 'eject',
    args: string[],
    onStderrLine?: (line: string) => void
  ): Promise<{ stdout: string; stderr: string; code: number }> {
    return new Promise((resolve, reject) => {
      // Fixed executable & fixed argument array, shell: false — zero shell injection surface
      const child = spawn(executable, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      this.activeChild = child;
      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderr += text;
        if (onStderrLine) {
          for (const l of text.split(/\r?\n/)) {
            if (l.trim()) onStderrLine(l.trim());
          }
        }
      });
      child.on('error', (err) => {
        this.activeChild = null;
        reject(err);
      });
      child.on('close', (code) => {
        this.activeChild = null;
        resolve({ stdout, stderr, code: code ?? 1 });
      });
    });
  }

  public async listRecorders(): Promise<{ supported: boolean; drives: OpticalDriveInfo[]; warning?: string }> {
    let xorrisoRes: { stdout: string; stderr: string; code: number };
    try {
      xorrisoRes = await this.runFixedTool('xorriso', ['-devices']);
    } catch {
      return {
        supported: false,
        drives: [],
        warning: 'xorriso is not installed. Install with: sudo apt-get install xorriso'
      };
    }

    const drives: OpticalDriveInfo[] = [];
    const lines = `${xorrisoRes.stdout}\n${xorrisoRes.stderr}`.split(/\r?\n/);
    for (const line of lines) {
      // Example: 0  -dev '/dev/sr0' rwrw-- :  'HL-DT-ST' 'DVDRAM GH24NSD1'
      const m = line.match(/-dev\s+'(\/dev\/sr[0-9]{1,2})'\s+(\S+)\s*:\s*'([^']*)'\s*'([^']*)'/);
      if (!m) continue;
      const dev = assertValidLinuxOpticalDevice(m[1]);
      const perms = m[2];
      const vendor = m[3].trim();
      const product = m[4].trim();

      let canWrite = perms.includes('rw');
      let accessWarning: string | undefined;
      try {
        fs.accessSync(dev, fs.constants.R_OK | fs.constants.W_OK);
      } catch {
        canWrite = false;
        accessWarning = `Current user lacks read/write access to ${dev}. Add user to the 'cdrom' group (sudo usermod -aG cdrom $USER).`;
      }

      const detail = await this.inspectDeviceMedia(dev, vendor, product, canWrite, accessWarning);
      drives.push(detail);
    }

    return {
      supported: true,
      drives,
      warning: drives.length === 0 ? 'No Linux optical recorder (/dev/sr*) detected.' : undefined
    };
  }

  private async inspectDeviceMedia(
    dev: string,
    vendorId: string,
    productId: string,
    supportsWrite: boolean,
    accessWarning?: string
  ): Promise<OpticalDriveInfo> {
    let mediaLoaded = false;
    let mediaBlank = false;
    let mediaWritable = false;
    let mediaType = 'NONE';
    let freeBytes = 0;
    let totalBytes = 0;

    try {
      const toc = await this.runFixedTool('xorriso', ['-outdev', dev, '-toc']);
      const combined = `${toc.stdout}\n${toc.stderr}`;
      const typeMatch = combined.match(/Media current\s*:\s*([^\r\n]+)/i);
      if (typeMatch) {
        mediaType = typeMatch[1].trim();
        mediaLoaded = !/none|not present/i.test(mediaType);
      }
      const statusMatch = combined.match(/Media status\s*:\s*([^\r\n]+)/i);
      if (statusMatch) {
        const st = statusMatch[1].trim().toLowerCase();
        mediaBlank = st.includes('is blank');
        mediaWritable = mediaBlank && supportsWrite;
      }
      const summaryMatch = combined.match(/Media summary\s*:\s*.*?\b(\d+)([kmg])?\s+free/i);
      if (summaryMatch) {
        const val = Number(summaryMatch[1]);
        const unit = (summaryMatch[2] || '').toLowerCase();
        const mult = unit === 'g' ? 1024 ** 3 : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 2048;
        freeBytes = Math.floor(val * mult);
        totalBytes = freeBytes;
      }
    } catch {
      // No media loaded or unreadable
    }

    return {
      id: dev,
      driveLetterOrDevice: dev,
      vendorId,
      productId,
      displayName: `${vendorId} ${productId} (${dev})`.trim(),
      supportsWrite,
      mediaLoaded,
      mediaType,
      mediaBlank,
      mediaWritable,
      freeBytes,
      totalBytes,
      supportedWriteSpeeds: [],
      platform: 'linux',
      accessWarning
    };
  }

  public async getMediaInfo(driveId: string): Promise<OpticalDriveInfo> {
    const dev = assertValidLinuxOpticalDevice(driveId);
    const list = await this.listRecorders();
    const found = list.drives.find((d) => d.id === dev);
    if (found) return found;
    return this.inspectDeviceMedia(dev, 'Optical', 'Recorder', false, `Recorder ${dev} not listed by xorriso -devices`);
  }

  public async createIsoImage(params: {
    sourceDir: string;
    outputIsoPath: string;
    volumeLabel: string;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<IsoCreationResult> {
    const src = path.resolve(params.sourceDir);
    const outIso = path.resolve(params.outputIsoPath);
    const label = sanitizeIsoVolumeLabel(params.volumeLabel);
    fs.mkdirSync(path.dirname(outIso), { recursive: true });
    if (fs.existsSync(outIso)) fs.unlinkSync(outIso);

    params.onProgress?.({ stage: 'PREPARING_MEDIA', percent: 10, message: 'Creating ISO9660+Joliet+RockRidge image via xorriso' });

    const res = await this.runFixedTool(
      'xorriso',
      ['-as', 'mkisofs', '-R', '-J', '-V', label, '-o', outIso, src],
      (line) => {
        const pctMatch = line.match(/(\d+(?:\.\d+)?)%\s+done/);
        if (pctMatch) {
          params.onProgress?.({ stage: 'PREPARING_MEDIA', percent: Math.min(99, Math.round(Number(pctMatch[1]))), message: line });
        }
      }
    );

    if (res.code !== 0 || !fs.existsSync(outIso)) {
      throw new Error(`xorriso ISO creation failed (exit ${res.code}): ${res.stderr.slice(-400)}`);
    }

    const stat = fs.statSync(outIso);
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outIso)).digest('hex');
    params.onProgress?.({ stage: 'PREPARING_MEDIA', percent: 100, message: 'ISO image created successfully' });

    return {
      isoPath: outIso,
      volumeLabel: label,
      sizeBytes: stat.size,
      sha256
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
    const dev = assertValidLinuxOpticalDevice(params.driveId);
    const info = await this.getMediaInfo(dev);
    if (!info.mediaLoaded) {
      const e = new Error('No optical disc loaded in selected Linux recorder') as Error & { code?: string };
      e.code = 'MEDIA_REQUIRED';
      throw e;
    }
    if (!info.mediaBlank) {
      const e = new Error('Loaded Linux optical disc is not blank; VIARA never automatically overwrites or formats existing discs') as Error & { code?: string };
      e.code = 'MEDIA_NOT_BLANK';
      throw e;
    }

    const args = [
      '-dev', dev,
      '-volid', sanitizeIsoVolumeLabel(params.volumeLabel),
      '-joliet', 'on',
      '-rockridge', 'on',
      '-map', path.resolve(params.sourceDir), '/',
      '-close', params.finalize === false ? 'off' : 'on',
      '-commit'
    ];
    if (params.writeSpeed && params.writeSpeed > 0) {
      args.unshift('-speed', `${Math.floor(params.writeSpeed)}k`);
    }

    params.onProgress?.({ stage: 'BURNING', percent: 10, message: `Writing optical media on ${dev} via xorriso` });
    const res = await this.runFixedTool('xorriso', args, (line) => {
      const m = line.match(/(\d+(?:\.\d+)?)%/);
      if (m) params.onProgress?.({ stage: 'BURNING', percent: Math.min(99, Math.round(Number(m[1]))), message: line });
    });

    if (res.code !== 0) {
      throw new Error(`xorriso optical burn failed (exit ${res.code}): ${res.stderr.slice(-400)}`);
    }
    params.onProgress?.({ stage: 'FINALIZING', percent: 100, message: 'Linux optical disc burn & finalization completed' });
    return { driveId: dev, finalized: params.finalize !== false, driveMountOrLetter: dev };
  }

  public async burnIso(params: {
    driveId: string;
    isoPath: string;
    writeSpeed?: number;
    finalize?: boolean;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<DiscBurnResult> {
    const dev = assertValidLinuxOpticalDevice(params.driveId);
    const info = await this.getMediaInfo(dev);
    if (!info.mediaLoaded || !info.mediaBlank) {
      const e = new Error('Blank writable optical disc required; refusing overwrite') as Error & { code?: string };
      e.code = info.mediaLoaded ? 'MEDIA_NOT_BLANK' : 'MEDIA_REQUIRED';
      throw e;
    }

    const args = ['-as', 'cdrecord', `dev=${dev}`, '-v'];
    if (params.finalize !== false) args.push('-dao');
    if (params.writeSpeed && params.writeSpeed > 0) args.push(`speed=${Math.floor(params.writeSpeed)}`);
    args.push(path.resolve(params.isoPath));

    params.onProgress?.({ stage: 'BURNING', percent: 10, message: `Burning ISO to ${dev} via xorriso` });
    const res = await this.runFixedTool('xorriso', args, (line) => {
      const m = line.match(/(\d+(?:\.\d+)?)%/);
      if (m) params.onProgress?.({ stage: 'BURNING', percent: Math.min(99, Math.round(Number(m[1]))), message: line });
    });
    if (res.code !== 0) {
      throw new Error(`xorriso ISO burn failed (exit ${res.code}): ${res.stderr.slice(-400)}`);
    }
    params.onProgress?.({ stage: 'FINALIZING', percent: 100, message: 'Linux ISO burn completed' });
    return { driveId: dev, finalized: params.finalize !== false, driveMountOrLetter: dev };
  }

  public async ejectRecorder(driveId: string): Promise<void> {
    const dev = assertValidLinuxOpticalDevice(driveId);
    await this.runFixedTool('eject', [dev]);
  }

  public cancelActiveOperation(): void {
    if (this.activeChild) {
      try {
        this.activeChild.kill('SIGTERM');
      } catch { /* ignore */ }
    }
  }
}
