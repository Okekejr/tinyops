import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PrHealthDigestProcessor } from './pr-health-digest.processor';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const mockDigestService = {
  sendDigestsForAllOrgs: vi.fn().mockResolvedValue({ processed: 5, failed: 0 }),
  sendDigestsForOrgs: vi.fn().mockResolvedValue({ processed: 2, failed: 0 }),
};

describe('PrHealthDigestProcessor', () => {
  let processor: PrHealthDigestProcessor;

  beforeEach(() => {
    vi.clearAllMocks();
    processor = new PrHealthDigestProcessor(mockDigestService as never);
  });

  it('routes default jobs to sendDigestsForAllOrgs', async () => {
    const job = { name: 'daily-digest', id: 'job-1', data: {} } as never;
    await processor.process(job);
    expect(mockDigestService.sendDigestsForAllOrgs).toHaveBeenCalledTimes(1);
    expect(mockDigestService.sendDigestsForOrgs).not.toHaveBeenCalled();
  });

  it('routes digest-retry jobs to sendDigestsForOrgs', async () => {
    const job = {
      name: 'digest-retry',
      id: 'job-2',
      data: { orgEntries: [['org-1', 'o/r1'], ['org-2', 'o/r2']], isRetry: true },
    } as never;

    await processor.process(job);
    expect(mockDigestService.sendDigestsForOrgs).toHaveBeenCalledWith([['org-1', 'o/r1'], ['org-2', 'o/r2']]);
    expect(mockDigestService.sendDigestsForAllOrgs).not.toHaveBeenCalled();
  });

  it('skips digest-retry when orgEntries is missing', async () => {
    const job = { name: 'digest-retry', id: 'job-3', data: {} } as never;
    await processor.process(job);
    expect(mockDigestService.sendDigestsForOrgs).not.toHaveBeenCalled();
    expect(mockDigestService.sendDigestsForAllOrgs).not.toHaveBeenCalled();
  });

  it('skips digest-retry when orgEntries is empty array', async () => {
    const job = { name: 'digest-retry', id: 'job-4', data: { orgEntries: [] } } as never;
    await processor.process(job);
    expect(mockDigestService.sendDigestsForOrgs).not.toHaveBeenCalled();
  });

  it('skips digest-retry when orgEntries is not an array', async () => {
    const job = { name: 'digest-retry', id: 'job-5', data: { orgEntries: 'bad' } } as never;
    await processor.process(job);
    expect(mockDigestService.sendDigestsForOrgs).not.toHaveBeenCalled();
  });

  it('skips digest-retry when data is null', async () => {
    const job = { name: 'digest-retry', id: 'job-6', data: null } as never;
    await processor.process(job);
    expect(mockDigestService.sendDigestsForOrgs).not.toHaveBeenCalled();
  });
});
