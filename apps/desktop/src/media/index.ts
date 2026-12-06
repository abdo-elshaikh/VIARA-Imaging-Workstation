import type { DiscBurner } from './discBurner';
import { LinuxXorrisoDiscBurner } from './linuxXorrisoAdapter';
import { WindowsImapiDiscBurner } from './windowsImapiAdapter';

export * from './discBurner';
export * from './dicomdirBuilder';
export * from './mediaPackager';
export * from './windowsImapiAdapter';
export * from './linuxXorrisoAdapter';
export * from './burnJobManager';

export function createDiscBurner(options?: { windowsHelperExePath?: string }): DiscBurner {
  if (process.platform === 'win32') {
    return new WindowsImapiDiscBurner(options?.windowsHelperExePath);
  }
  return new LinuxXorrisoDiscBurner();
}
