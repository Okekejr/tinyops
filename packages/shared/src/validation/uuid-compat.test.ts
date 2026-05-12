import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import crypto from 'crypto';

describe('UUID validation compatibility (behavioral contract)', () => {
  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const zodUuid = z.string().uuid();

  it('z.string().uuid() accepts crypto.randomUUID() output', () => {
    const uuid = crypto.randomUUID();
    expect(zodUuid.safeParse(uuid).success).toBe(true);
    expect(UUID_REGEX.test(uuid)).toBe(true);
  });

  it('z.string().uuid() accepts lowercase UUIDs', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(zodUuid.safeParse(uuid).success).toBe(true);
  });

  it('z.string().uuid() accepts uppercase UUIDs', () => {
    const uuid = '550E8400-E29B-41D4-A716-446655440000';
    expect(zodUuid.safeParse(uuid).success).toBe(true);
  });

  it('both reject invalid UUIDs', () => {
    const invalid = 'not-a-uuid';
    expect(zodUuid.safeParse(invalid).success).toBe(false);
    expect(UUID_REGEX.test(invalid)).toBe(false);
  });

  it('both reject UUIDs with wrong length', () => {
    const short = '550e8400-e29b-41d4-a716-44665544000';
    expect(zodUuid.safeParse(short).success).toBe(false);
    expect(UUID_REGEX.test(short)).toBe(false);
  });

  it('regex and z.string().uuid() agree on 100 random UUIDs', () => {
    for (let i = 0; i < 100; i++) {
      const uuid = crypto.randomUUID();
      const regexResult = UUID_REGEX.test(uuid);
      const zodResult = zodUuid.safeParse(uuid).success;
      expect(regexResult).toBe(zodResult);
    }
  });
});
