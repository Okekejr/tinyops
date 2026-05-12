import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkTimeoutWarning } from './timeout-warning';
import { logger } from './logger';

vi.mock('./logger', () => ({
  logger: { warn: vi.fn() },
}));

describe('checkTimeoutWarning', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does NOT log when elapsed < 80% of timeout', () => {
    checkTimeoutWarning('test-op', 7_000, 10_000);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs warning when elapsed = 80% of timeout', () => {
    checkTimeoutWarning('test-op', 8_000, 10_000);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('logs warning when elapsed > 80% of timeout', () => {
    checkTimeoutWarning('test-op', 9_500, 10_000);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('includes correct structured fields in log output', () => {
    checkTimeoutWarning('digest-org', 48_000, 60_000);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        operationName: 'digest-org',
        elapsedMs: 48_000,
        timeoutMs: 60_000,
        percentUsed: 80,
      }),
      expect.stringContaining('digest-org'),
    );
  });

  it('includes custom context fields in log output', () => {
    checkTimeoutWarning('org-scan', 50_000, 60_000, { orgId: 'org-123', reposScanned: 42 });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        operationName: 'org-scan',
        orgId: 'org-123',
        reposScanned: 42,
      }),
      expect.any(String),
    );
  });

  it('does not log at 79% of timeout', () => {
    checkTimeoutWarning('test-op', 7_900, 10_000);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
