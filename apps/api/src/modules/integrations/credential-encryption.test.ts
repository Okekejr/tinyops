import { describe, it, expect, vi, beforeEach } from 'vitest';
import { encrypt, decrypt, encryptCredentials, decryptCredentials } from './credential-encryption';
import { randomBytes } from 'crypto';

const TEST_KEY = randomBytes(32).toString('hex');

describe('credential encryption', () => {
  beforeEach(() => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
  });

  it('encrypts and decrypts a string', () => {
    const plaintext = 'my-secret-token';
    const encrypted = encrypt(plaintext);
    expect(encrypted).not.toBe(plaintext);
    expect(encrypted).toContain(':');
    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it('produces different ciphertext each time (random IV)', () => {
    const plaintext = 'same-input';
    const a = encrypt(plaintext);
    const b = encrypt(plaintext);
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe(plaintext);
    expect(decrypt(b)).toBe(plaintext);
  });

  it('encrypts and decrypts JSON credentials', () => {
    const creds = { token: 'ghp_abc123', repo: 'user/repo' };
    const encrypted = encryptCredentials(creds);
    const decrypted = decryptCredentials(encrypted);
    expect(decrypted).toEqual(creds);
  });

  it('fails decryption with wrong key', () => {
    const encrypted = encrypt('secret');
    const wrongKey = randomBytes(32).toString('hex');
    vi.stubEnv('ENCRYPTION_KEY', wrongKey);
    expect(() => decrypt(encrypted)).toThrow();
  });

  it('fails on tampered ciphertext', () => {
    const encrypted = encrypt('secret');
    const parts = encrypted.split(':');
    // Invert every byte of the auth tag to guarantee tampering
    parts[1] = parts[1].split('').map(c => {
      const n = parseInt(c, 16);
      return (n ^ 0xf).toString(16);
    }).join('');
    expect(() => decrypt(parts.join(':'))).toThrow();
  });

  it('fails on invalid format', () => {
    expect(() => decrypt('not-valid-format')).toThrow('Invalid encrypted data format');
  });

  it('throws when ENCRYPTION_KEY is missing', () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(() => encrypt('test')).toThrow();
  });

  it('throws when ENCRYPTION_KEY is wrong length', () => {
    vi.stubEnv('ENCRYPTION_KEY', 'abcd');
    expect(() => encrypt('test')).toThrow('ENCRYPTION_KEY must be 64 hex characters');
  });
});
