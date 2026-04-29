import type { ScanPhase, ScanStatusResponse } from '@tinyops/shared';

export function getScanMessage(phase: ScanPhase, progress: ScanStatusResponse['progress']): string {
  switch (phase) {
    case 'connecting': return 'Initializing scan...';
    case 'discovering': return 'Finding your repositories...';
    case 'scanning':
      if (!progress) return 'Scanning repositories...';
      if (progress.currentRepo) return `Checking ${progress.currentRepo}...`;
      return `Scanned ${progress.scanned} of ${progress.total} repositories`;
    case 'analyzing': return 'Generating recommendations...';
    case 'complete': return 'Scan complete';
    case 'failed': return 'Scan failed';
  }
}
