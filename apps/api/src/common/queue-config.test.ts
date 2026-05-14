import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('queue-config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('QUEUE_NAMES', () => {
    it('exports all queue name constants as non-empty strings', async () => {
      const { QUEUE_NAMES } = await import('./queue-config');
      expect(Object.keys(QUEUE_NAMES).length).toBe(21);
      for (const value of Object.values(QUEUE_NAMES)) {
        expect(typeof value).toBe('string');
        expect(value.length).toBeGreaterThan(0);
      }
    });

    it('has unique values', async () => {
      const { QUEUE_NAMES } = await import('./queue-config');
      const values = Object.values(QUEUE_NAMES);
      expect(new Set(values).size).toBe(values.length);
    });
  });

  describe('TIMEOUTS with env var overrides', () => {
    it('uses default when env var not set', async () => {
      delete process.env.DIGEST_PER_ORG_TIMEOUT_MS;
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.DIGEST_PER_ORG_MS).toBe(60_000);
    });

    it('uses env var when set to valid number', async () => {
      process.env.DIGEST_PER_ORG_TIMEOUT_MS = '120000';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.DIGEST_PER_ORG_MS).toBe(120_000);
    });

    it('falls back to default on invalid env var', async () => {
      process.env.DIGEST_PER_ORG_TIMEOUT_MS = 'not-a-number';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.DIGEST_PER_ORG_MS).toBe(60_000);
    });

    it('uses default CLEANUP_BATCH_MS when env var not set', async () => {
      delete process.env.CLEANUP_TIMEOUT_MS;
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.CLEANUP_BATCH_MS).toBe(30_000);
    });

    it('overrides CLEANUP_BATCH_MS from env', async () => {
      process.env.CLEANUP_TIMEOUT_MS = '45000';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.CLEANUP_BATCH_MS).toBe(45_000);
    });

    it('uses default SCAN_HARD_TIMEOUT_MS when env var not set', async () => {
      delete process.env.SCAN_HARD_TIMEOUT_MS;
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.SCAN_HARD_TIMEOUT_MS).toBe(90_000);
    });

    it('overrides SCAN_HARD_TIMEOUT_MS from env', async () => {
      process.env.SCAN_HARD_TIMEOUT_MS = '120000';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.SCAN_HARD_TIMEOUT_MS).toBe(120_000);
    });

    it('uses default SCAN_PER_PHASE_MS when env var not set', async () => {
      delete process.env.SCAN_TIMEOUT_MS;
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.SCAN_PER_PHASE_MS).toBe(60_000);
    });

    it('handles READ_IN_APP_DELAY_MS default (env not set)', async () => {
      delete process.env.READ_IN_APP_DELAY_MS;
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.READ_IN_APP_DELAY_MS).toBe(60_000);
    });

    it('allows READ_IN_APP_DELAY_MS to be set to 0', async () => {
      process.env.READ_IN_APP_DELAY_MS = '0';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.READ_IN_APP_DELAY_MS).toBe(0);
    });

    it('uses numeric value for READ_IN_APP_DELAY_MS override', async () => {
      process.env.READ_IN_APP_DELAY_MS = '30000';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.READ_IN_APP_DELAY_MS).toBe(30_000);
    });

    it('falls back to default for invalid READ_IN_APP_DELAY_MS', async () => {
      process.env.READ_IN_APP_DELAY_MS = 'not-a-number';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.READ_IN_APP_DELAY_MS).toBe(60_000);
    });
  });

  describe('CRON_PATTERNS with env var overrides', () => {
    it('uses default cron when env var not set', async () => {
      delete process.env.CRON_PR_HEALTH_DIGEST;
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 9 * * *');
    });

    it('accepts valid cron override', async () => {
      process.env.CRON_PR_HEALTH_DIGEST = '0 14 * * *';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 14 * * *');
    });

    it('accepts cron with step values', async () => {
      process.env.CRON_PR_HEALTH_DIGEST = '*/5 * * * *';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('*/5 * * * *');
    });

    it('falls back to default on invalid cron pattern', async () => {
      process.env.CRON_PR_HEALTH_DIGEST = 'not-a-cron';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 9 * * *');
    });

    it('falls back on empty string cron override', async () => {
      process.env.CRON_PR_HEALTH_DIGEST = '';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 9 * * *');
    });

    it('uses default recovery interval when env var not set', async () => {
      delete process.env.PR_HEALTH_RECOVERY_INTERVAL_MS;
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_RECOVERY_INTERVAL_MS).toBe(15 * 60 * 1000);
    });

    it('overrides recovery interval from env', async () => {
      process.env.PR_HEALTH_RECOVERY_INTERVAL_MS = '600000';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_RECOVERY_INTERVAL_MS).toBe(600_000);
    });
  });

  describe('BATCH_SIZES', () => {
    it('exports expected batch size values', async () => {
      const { BATCH_SIZES } = await import('./queue-config');
      expect(BATCH_SIZES.CLEANUP).toBe(5_000);
      expect(BATCH_SIZES.RULES_PAGE).toBe(500);
      expect(BATCH_SIZES.MAX_ITERATIONS).toBe(200);
      expect(BATCH_SIZES.EMAIL_BATCH).toBe(10);
      expect(BATCH_SIZES.SCAN_API_CALL_BUDGET).toBe(400);
      expect(BATCH_SIZES.SCAN_MAX_CONCURRENCY).toBe(5);
    });
  });

  describe('JOB_RETENTION', () => {
    it('exports three tiers of retention values', async () => {
      const { JOB_RETENTION } = await import('./queue-config');
      expect(JOB_RETENTION.SHORT_COMPLETE).toBe(7);
      expect(JOB_RETENTION.SHORT_FAIL).toBe(14);
      expect(JOB_RETENTION.MEDIUM_COMPLETE).toBe(24);
      expect(JOB_RETENTION.MEDIUM_FAIL).toBe(48);
      expect(JOB_RETENTION.LONG_COMPLETE).toBe(30);
      expect(JOB_RETENTION.LONG_FAIL).toBe(60);
    });
  });

  describe('DURATIONS', () => {
    it('exports day-length constants', async () => {
      const { DURATIONS } = await import('./queue-config');
      expect(DURATIONS.ONE_DAY_MS).toBe(86_400_000);
      expect(DURATIONS.ONE_DAY_SECONDS).toBe(86_400);
    });
  });

  describe('RETENTION', () => {
    it('exports retention period values', async () => {
      const { RETENTION } = await import('./queue-config');
      expect(RETENTION.FAILED_OPS_DAYS).toBe(30);
    });
  });
});
