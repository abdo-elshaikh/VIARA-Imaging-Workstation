export interface OpticalDriveInfo {
  id: string;
  driveLetterOrDevice: string;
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
  supportedWriteSpeeds: number[];
  platform: 'win32' | 'linux';
  accessWarning?: string;
}

export interface BurnProgressEvent {
  stage: string;
  percent: number;
  message: string;
}

export interface IsoCreationResult {
  isoPath: string;
  volumeLabel: string;
  sizeBytes: number;
  sha256: string;
}

export interface DiscBurnResult {
  driveId: string;
  finalized: boolean;
  driveMountOrLetter?: string;
}

export interface DiscBurner {
  readonly platform: 'win32' | 'linux';
  listRecorders(): Promise<{ supported: boolean; drives: OpticalDriveInfo[]; warning?: string }>;
  getMediaInfo(driveId: string): Promise<OpticalDriveInfo>;
  createIsoImage(params: {
    sourceDir: string;
    outputIsoPath: string;
    volumeLabel: string;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<IsoCreationResult>;
  burnDirectory(params: {
    driveId: string;
    sourceDir: string;
    volumeLabel: string;
    writeSpeed?: number;
    finalize?: boolean;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<DiscBurnResult>;
  burnIso(params: {
    driveId: string;
    isoPath: string;
    writeSpeed?: number;
    finalize?: boolean;
    onProgress?: (ev: BurnProgressEvent) => void;
  }): Promise<DiscBurnResult>;
  ejectRecorder(driveId: string): Promise<void>;
  cancelActiveOperation(): void;
}
