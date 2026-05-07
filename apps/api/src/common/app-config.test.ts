import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('appConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('frontendUrl', () => {
    it('returns FRONTEND_URL when set', async () => {
      process.env.FRONTEND_URL = 'https://staging.tinyops.cc';
      const { appConfig } = await import('./app-config');
      expect(appConfig.frontendUrl).toBe('https://staging.tinyops.cc');
    });

    it('throws when FRONTEND_URL is missing in non-test env', async () => {
      delete process.env.FRONTEND_URL;
      delete process.env.NODE_ENV;
      delete process.env.VITEST;
      const { appConfig } = await import('./app-config');
      expect(() => appConfig.frontendUrl).toThrow('FRONTEND_URL environment variable is required');
    });

    it('returns localhost fallback in test env', async () => {
      delete process.env.FRONTEND_URL;
      process.env.VITEST = 'true';
      const { appConfig } = await import('./app-config');
      expect(appConfig.frontendUrl).toBe('http://localhost:3000');
    });
  });

  describe('storage', () => {
    it('returns storage config from env vars', async () => {
      process.env.STORAGE_BUCKET = 'my-bucket';
      process.env.STORAGE_PUBLIC_URL = 'https://cdn.example.com';
      process.env.STORAGE_ENDPOINT = 'https://s3.example.com';
      process.env.STORAGE_ACCESS_KEY = 'key123';
      process.env.STORAGE_SECRET_KEY = 'secret456';
      const { appConfig } = await import('./app-config');
      expect(appConfig.storage).toEqual({
        bucket: 'my-bucket',
        publicUrl: 'https://cdn.example.com',
        endpoint: 'https://s3.example.com',
        accessKey: 'key123',
        secretKey: 'secret456',
      });
    });

    it('returns empty strings when storage vars are missing', async () => {
      const { appConfig } = await import('./app-config');
      expect(appConfig.storage.bucket).toBe('');
    });
  });

  describe('isStorageConfigured', () => {
    it('returns true when all storage vars are set', async () => {
      process.env.STORAGE_BUCKET = 'b';
      process.env.STORAGE_PUBLIC_URL = 'u';
      process.env.STORAGE_ENDPOINT = 'e';
      process.env.STORAGE_ACCESS_KEY = 'a';
      process.env.STORAGE_SECRET_KEY = 's';
      const { appConfig } = await import('./app-config');
      expect(appConfig.isStorageConfigured).toBe(true);
    });

    it('returns false when any storage var is missing', async () => {
      process.env.STORAGE_BUCKET = 'b';
      const { appConfig } = await import('./app-config');
      expect(appConfig.isStorageConfigured).toBe(false);
    });
  });

  describe('resendWebhookSecret', () => {
    it('returns the secret when set', async () => {
      process.env.RESEND_WEBHOOK_SECRET = 'whsec_test123';
      const { appConfig } = await import('./app-config');
      expect(appConfig.resendWebhookSecret).toBe('whsec_test123');
    });

    it('returns undefined when not set', async () => {
      delete process.env.RESEND_WEBHOOK_SECRET;
      const { appConfig } = await import('./app-config');
      expect(appConfig.resendWebhookSecret).toBeUndefined();
    });
  });
});
