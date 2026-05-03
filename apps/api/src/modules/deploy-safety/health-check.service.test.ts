import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockResolve4 = vi.fn<(hostname: string) => Promise<string[]>>();
const mockResolve6 = vi.fn<(hostname: string) => Promise<string[]>>();

vi.mock('dns', () => ({
  promises: { resolve4: mockResolve4, resolve6: mockResolve6 },
}));

const mockFetch = vi.fn<typeof globalThis.fetch>();

let HealthCheckService: typeof import('./health-check.service').HealthCheckService;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', mockFetch);
  mockResolve4.mockResolvedValue(['93.184.216.34']);
  mockResolve6.mockResolvedValue([]);
  const mod = await import('./health-check.service');
  HealthCheckService = mod.HealthCheckService;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function makeService() {
  return new HealthCheckService();
}

describe('HealthCheckService', () => {
  describe('validateUrl', () => {
    it('accepts HTTPS URL with no explicit port (default 443)', async () => {
      const svc = makeService();
      await expect(svc.validateUrl('https://example.com/health')).resolves.toBeUndefined();
    });

    it('accepts HTTPS URL with explicit port 443', async () => {
      const svc = makeService();
      await expect(svc.validateUrl('https://example.com:443/health')).resolves.toBeUndefined();
    });

    it('rejects an invalid URL format', async () => {
      const svc = makeService();
      await expect(svc.validateUrl('not-a-url')).rejects.toThrow('Invalid URL format');
    });

    it('rejects HTTP URLs (non-HTTPS)', async () => {
      const svc = makeService();
      await expect(svc.validateUrl('http://example.com/health')).rejects.toThrow('must use HTTPS');
    });

    it('rejects HTTPS URL with explicit non-443 port', async () => {
      const svc = makeService();
      await expect(svc.validateUrl('https://example.com:8443/health')).rejects.toThrow('must use port 443');
    });

    it('rejects URLs that resolve to 127.x.x.x (loopback)', async () => {
      mockResolve4.mockResolvedValue(['127.0.0.1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to 10.x.x.x (Class A private)', async () => {
      mockResolve4.mockResolvedValue(['10.0.1.5']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to 172.16-31.x.x (Class B private)', async () => {
      mockResolve4.mockResolvedValue(['172.16.0.1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');

      mockResolve4.mockResolvedValue(['172.31.255.255']);
      await expect(svc.validateUrl('https://evil2.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to 192.168.x.x (Class C private)', async () => {
      mockResolve4.mockResolvedValue(['192.168.1.1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to 169.254.x.x (link-local)', async () => {
      mockResolve4.mockResolvedValue(['169.254.169.254']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to 0.x.x.x', async () => {
      mockResolve4.mockResolvedValue(['0.0.0.0']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to ::1 (IPv6 loopback)', async () => {
      mockResolve4.mockRejectedValue(new Error('no IPv4'));
      mockResolve6.mockResolvedValue(['::1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to fd00:: (IPv6 ULA)', async () => {
      mockResolve4.mockRejectedValue(new Error('no IPv4'));
      mockResolve6.mockResolvedValue(['fd12:3456::1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs that resolve to fe80:: (IPv6 link-local)', async () => {
      mockResolve4.mockRejectedValue(new Error('no IPv4'));
      mockResolve6.mockResolvedValue(['fe80::1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://evil.com')).rejects.toThrow('private or internal network');
    });

    it('rejects URLs whose hostname resolves to zero addresses (both resolvers reject)', async () => {
      mockResolve4.mockRejectedValue(new Error('ENOTFOUND'));
      mockResolve6.mockRejectedValue(new Error('ENOTFOUND'));
      const svc = makeService();
      await expect(svc.validateUrl('https://nonexistent.invalid')).rejects.toThrow('Cannot resolve hostname');
    });

    it('rejects URLs when only one resolver returns private IP among public IPs', async () => {
      mockResolve4.mockResolvedValue(['93.184.216.34', '10.0.0.1']);
      const svc = makeService();
      await expect(svc.validateUrl('https://mixed.com')).rejects.toThrow('private or internal network');
    });

    it('accepts URLs that resolve to public IPs only', async () => {
      mockResolve4.mockResolvedValue(['93.184.216.34']);
      mockResolve6.mockResolvedValue(['2606:2800:220:1:248:1893:25c8:1946']);
      const svc = makeService();
      await expect(svc.validateUrl('https://example.com')).resolves.toBeUndefined();
    });
  });

  describe('check', () => {
    it('returns healthy:true for a 200 response', async () => {
      mockFetch.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(true);
      expect(result.statusCode).toBe(200);
      expect(result.responseTimeMs).toBeGreaterThanOrEqual(0);
    });

    it('returns healthy:false for a 500 response', async () => {
      mockFetch.mockResolvedValue(new Response('Error', { status: 500 }));
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(false);
      expect(result.statusCode).toBe(500);
    });

    it('returns healthy:false with error when request times out (AbortError)', async () => {
      mockFetch.mockImplementation(() => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        return Promise.reject(err);
      });
      const svc = makeService();
      const result = await svc.check('https://example.com/health', 100);
      expect(result.healthy).toBe(false);
      expect(result.statusCode).toBeNull();
      expect(result.error).toContain('timed out');
    });

    it('returns healthy:false when redirect target points to private IP (SSRF bypass)', async () => {
      mockFetch.mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: 'https://internal.example.com/health' },
        }),
      );
      // The redirect target resolves to a private IP
      mockResolve4.mockResolvedValueOnce(['93.184.216.34']); // original URL
      mockResolve4.mockResolvedValueOnce(['10.0.0.1']); // redirect target
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(false);
      expect(result.error).toContain('not allowed');
    });

    it('returns healthy:false when redirect target is non-HTTPS', async () => {
      mockFetch.mockResolvedValue(
        new Response(null, {
          status: 301,
          headers: { location: 'http://example.com/health' },
        }),
      );
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(false);
      expect(result.error).toContain('not allowed');
    });

    it('returns healthy:false with no error message when redirect has no Location header', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 302 }));
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(false);
      expect(result.statusCode).toBe(302);
      expect(result.error).toBeUndefined();
    });

    it('includes bodyPreview truncated to 200 chars', async () => {
      const longBody = 'x'.repeat(500);
      mockFetch.mockResolvedValue(new Response(longBody, { status: 200 }));
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.bodyPreview).toHaveLength(200);
    });

    it('returns healthy:false with error message on network failure', async () => {
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(false);
      expect(result.statusCode).toBeNull();
      expect(result.error).toBe('ECONNREFUSED');
    });

    it('returns undefined bodyPreview when res.text() throws', async () => {
      const res = new Response('body', { status: 200 });
      vi.spyOn(res, 'text').mockRejectedValue(new Error('read failed'));
      mockFetch.mockResolvedValue(res);
      const svc = makeService();
      const result = await svc.check('https://example.com/health');
      expect(result.healthy).toBe(true);
      expect(result.bodyPreview).toBeUndefined();
    });

    it('passes custom User-Agent header', async () => {
      mockFetch.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = makeService();
      await svc.check('https://example.com/health');
      const callArgs = mockFetch.mock.calls[0];
      const headers = callArgs[1]?.headers as Record<string, string>;
      expect(headers['User-Agent']).toContain('TinyOps');
    });

    it('uses manual redirect mode (does not auto-follow)', async () => {
      mockFetch.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = makeService();
      await svc.check('https://example.com/health');
      const callArgs = mockFetch.mock.calls[0];
      expect(callArgs[1]?.redirect).toBe('manual');
    });
  });
});
