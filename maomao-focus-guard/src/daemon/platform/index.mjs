import { Win32PlatformAdapter } from './win32.mjs';
import { LinuxPlatformAdapter } from './linux.mjs';

export function createPlatformAdapter() {
  if (process.platform === 'win32') {
    return new Win32PlatformAdapter();
  }
  return new LinuxPlatformAdapter();
}
