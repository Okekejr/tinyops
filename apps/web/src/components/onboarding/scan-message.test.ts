import { describe, it, expect } from 'vitest';
import { getScanMessage } from './scan-message';

describe('getScanMessage', () => {
  it('returns "Initializing scan..." for connecting phase', () => {
    expect(getScanMessage('connecting', null)).toBe('Initializing scan...');
  });

  it('returns "Finding your repositories..." for discovering phase', () => {
    expect(getScanMessage('discovering', null)).toBe('Finding your repositories...');
  });

  it('returns repo name when currentRepo is set during scanning', () => {
    const progress = { total: 10, scanned: 3, currentRepo: 'org/my-repo', recentRepos: [] };
    expect(getScanMessage('scanning', progress)).toBe('Checking org/my-repo...');
  });

  it('returns scanned/total count when no currentRepo during scanning', () => {
    const progress = { total: 10, scanned: 5, currentRepo: '', recentRepos: [] };
    expect(getScanMessage('scanning', progress)).toBe('Scanned 5 of 10 repositories');
  });

  it('returns "Generating recommendations..." for analyzing phase', () => {
    expect(getScanMessage('analyzing', null)).toBe('Generating recommendations...');
  });

  it('returns "Scan complete" for complete phase', () => {
    expect(getScanMessage('complete', null)).toBe('Scan complete');
  });

  it('returns "Scan failed" for failed phase', () => {
    expect(getScanMessage('failed', null)).toBe('Scan failed');
  });

  it('returns "Scanning repositories..." when scanning with null progress', () => {
    expect(getScanMessage('scanning', null)).toBe('Scanning repositories...');
  });
});
