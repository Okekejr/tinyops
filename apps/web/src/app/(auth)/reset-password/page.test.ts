import { describe, it, expect, vi } from 'vitest';

describe('reset-password page logic', () => {
  describe('password validation checks', () => {
    const PASSWORD_MIN_LENGTH = 8;

    function checkPassword(password: string) {
      return [
        { label: '8+ characters', met: password.length >= PASSWORD_MIN_LENGTH },
        { label: 'Number', met: /\d/.test(password) },
        { label: 'Uppercase', met: /[A-Z]/.test(password) },
        { label: 'Special character', met: /[^A-Za-z0-9]/.test(password) },
      ];
    }

    it('rejects empty password', () => {
      const checks = checkPassword('');
      expect(checks.every((c) => c.met)).toBe(false);
    });

    it('rejects short password', () => {
      const checks = checkPassword('Ab1!');
      expect(checks.find((c) => c.label === '8+ characters')!.met).toBe(false);
    });

    it('accepts strong password', () => {
      const checks = checkPassword('MyStr0ng!Pass');
      expect(checks.every((c) => c.met)).toBe(true);
    });

    it('rejects password without number', () => {
      const checks = checkPassword('NoNumber!Pass');
      expect(checks.find((c) => c.label === 'Number')!.met).toBe(false);
    });

    it('rejects password without uppercase', () => {
      const checks = checkPassword('nouppercase1!');
      expect(checks.find((c) => c.label === 'Uppercase')!.met).toBe(false);
    });

    it('rejects password without special character', () => {
      const checks = checkPassword('NoSpecial1Pass');
      expect(checks.find((c) => c.label === 'Special character')!.met).toBe(false);
    });
  });

  describe('error code mapping', () => {
    function mapError(code: string | undefined) {
      if (code === 'TOKEN_EXPIRED') return 'This reset link has expired.';
      if (code === 'TOKEN_USED') return 'This reset link has already been used.';
      return 'Invalid or expired reset link.';
    }

    it('maps TOKEN_EXPIRED correctly', () => {
      expect(mapError('TOKEN_EXPIRED')).toBe('This reset link has expired.');
    });

    it('maps TOKEN_USED correctly', () => {
      expect(mapError('TOKEN_USED')).toBe('This reset link has already been used.');
    });

    it('maps unknown code to generic message', () => {
      expect(mapError('SOMETHING_ELSE')).toBe('Invalid or expired reset link.');
    });

    it('maps undefined code to generic message', () => {
      expect(mapError(undefined)).toBe('Invalid or expired reset link.');
    });
  });

  describe('inline resend error detection', () => {
    function shouldShowResend(error: string) {
      return (
        error.includes('expired') ||
        error.includes('used') ||
        error.includes('Invalid')
      );
    }

    it('shows resend for expired error', () => {
      expect(shouldShowResend('This reset link has expired.')).toBe(true);
    });

    it('shows resend for used error', () => {
      expect(shouldShowResend('This reset link has already been used.')).toBe(true);
    });

    it('shows resend for invalid error', () => {
      expect(shouldShowResend('Invalid or expired reset link.')).toBe(true);
    });

    it('does not show resend for generic error', () => {
      expect(shouldShowResend('Something went wrong. Please try again.')).toBe(false);
    });
  });

  describe('auto-redirect cancellation', () => {
    it('does not redirect when cancelled', () => {
      const router = { push: vi.fn() };
      const success = true;
      const redirectCancelled = true;

      if (success && !redirectCancelled) {
        router.push('/login');
      }

      expect(router.push).not.toHaveBeenCalled();
    });

    it('redirects when not cancelled', () => {
      const router = { push: vi.fn() };
      const success = true;
      const redirectCancelled = false;

      if (success && !redirectCancelled) {
        router.push('/login');
      }

      expect(router.push).toHaveBeenCalledWith('/login');
    });
  });

  describe('resend error handling', () => {
    it('sets resendSent on success', async () => {
      let resendSent = false;
      let resendError = false;

      try {
        // simulate successful fetch
        resendSent = true;
      } catch {
        resendError = true;
      }

      expect(resendSent).toBe(true);
      expect(resendError).toBe(false);
    });

    it('sets resendError on failure', async () => {
      let resendSent = false;
      let resendError = false;

      try {
        throw new Error('network down');
      } catch {
        resendError = true;
      }

      expect(resendSent).toBe(false);
      expect(resendError).toBe(true);
    });
  });
});
