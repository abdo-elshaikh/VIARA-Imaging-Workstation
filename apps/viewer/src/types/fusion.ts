import type { Volume } from '../lib/volume';

export interface FusionVolumes {
  fixed: Volume;
  moving: Volume;
  sliceIndex: number;
  fixedModality?: string;
  movingModality?: string;
}
