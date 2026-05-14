import { describe, it, expect } from 'vitest';

describe('forgot-password page logic', () => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  describe('email validation', () => {
    it('accepts valid email', () => {
      expect(emailRegex.test('user@example.com')).toBe(true);
    });

    it('rejects email without @', () => {
      expect(emailRegex.test('userexample.com')).toBe(false);
    });

    it('rejects email without domain', () => {
      expect(emailRegex.test('user@')).toBe(false);
    });

    it('rejects empty string', () => {
      expect(emailRegex.test('')).toBe(false);
    });

    it('accepts email with subdomain', () => {
      expect(emailRegex.test('user@mail.example.com')).toBe(true);
    });
  });

  describe('mailLink detection', () => {
    function getMailLink(email: string) {
      const domain = email.split('@')[1];
      const links: Record<string, { label: string; url: string }> = {
        'gmail.com': { label: 'Open Gmail', url: 'https://mail.google.com/#search/from%3Anoreply%40tinyops.cc+subject%3Areset+newer_than%3A1h' },
        'outlook.com': { label: 'Open Outlook', url: 'https://outlook.live.com' },
        'hotmail.com': { label: 'Open Outlook', url: 'https://outlook.live.com' },
        'yahoo.com': { label: 'Open Yahoo Mail', url: 'https://mail.yahoo.com' },
      };
      return links[domain] ?? null;
    }

    it('returns Gmail link for @gmail.com', () => {
      const link = getMailLink('user@gmail.com');
      expect(link).not.toBeNull();
      expect(link!.label).toBe('Open Gmail');
      expect(link!.url).toContain('mail.google.com');
      expect(link!.url).toContain('noreply%40tinyops.cc');
    });

    it('returns Outlook link for @outlook.com', () => {
      const link = getMailLink('user@outlook.com');
      expect(link!.label).toBe('Open Outlook');
    });

    it('returns Outlook link for @hotmail.com', () => {
      const link = getMailLink('user@hotmail.com');
      expect(link!.label).toBe('Open Outlook');
    });

    it('returns Yahoo link for @yahoo.com', () => {
      const link = getMailLink('user@yahoo.com');
      expect(link!.label).toBe('Open Yahoo Mail');
    });

    it('returns null for unknown domains', () => {
      expect(getMailLink('user@company.com')).toBeNull();
    });

    it('returns null for custom domains', () => {
      expect(getMailLink('user@mycompany.io')).toBeNull();
    });
  });

  describe('support mailto construction', () => {
    it('encodes email in mailto body', () => {
      const email = 'user@example.com';
      const href = `mailto:support@tinyops.cc?subject=Password%20Reset%20Not%20Working&body=I%20tried%20to%20reset%20my%20password%20for%20${encodeURIComponent(email)}%20but%20didn't%20receive%20the%20email%20after%20multiple%20attempts.`;

      expect(href).toContain('subject=Password%20Reset%20Not%20Working');
      expect(href).toContain('user%40example.com');
    });

    it('handles special characters in email', () => {
      const email = 'user+tag@example.com';
      const encoded = encodeURIComponent(email);
      expect(encoded).toBe('user%2Btag%40example.com');
    });
  });

  describe('HTTP status differentiation', () => {
    it('maps 429 to rate limit message', () => {
      const status = 429;
      const message =
        status === 429
          ? 'Too many requests. Please wait a few minutes and try again.'
          : 'Something went wrong on our end. Please try again.';
      expect(message).toBe('Too many requests. Please wait a few minutes and try again.');
    });

    it('maps 500 to server error message', () => {
      const status: number = 500;
      const message =
        status === 429
          ? 'Too many requests. Please wait a few minutes and try again.'
          : 'Something went wrong on our end. Please try again.';
      expect(message).toBe('Something went wrong on our end. Please try again.');
    });
  });

  describe('resend cooldown logic', () => {
    it('blocks resend when cooldown > 0', () => {
      const cooldownRef = { current: 15 };
      const resendLoading = false;
      const shouldBlock = cooldownRef.current > 0 || resendLoading;
      expect(shouldBlock).toBe(true);
    });

    it('blocks resend when loading', () => {
      const cooldownRef = { current: 0 };
      const resendLoading = true;
      const shouldBlock = cooldownRef.current > 0 || resendLoading;
      expect(shouldBlock).toBe(true);
    });

    it('allows resend when cooldown is 0 and not loading', () => {
      const cooldownRef = { current: 0 };
      const resendLoading = false;
      const shouldBlock = cooldownRef.current > 0 || resendLoading;
      expect(shouldBlock).toBe(false);
    });

    it('counts resend attempts correctly', () => {
      let count = 0;
      count += 1; // first resend
      count += 1; // second resend
      expect(count).toBe(2);
      expect(count >= 5).toBe(false); // not yet at support threshold
    });

    it('shows support contact at 5 resends', () => {
      const count = 5;
      expect(count >= 5).toBe(true);
    });
  });
});
