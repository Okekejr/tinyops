import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_REGEX = /^[0-9a-f]{40}$/i;

function validateOverrideBody(body: Record<string, unknown>) {
  const { evaluationId, repo, prNumber, sha, reason } = body;
  if (typeof evaluationId !== 'string' || !UUID_REGEX.test(evaluationId))
    throw new BadRequestException('evaluationId must be a valid UUID');
  if (typeof repo !== 'string' || repo.length === 0 || repo.length > 255)
    throw new BadRequestException('repo must be a string between 1 and 255 characters');
  if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1)
    throw new BadRequestException('prNumber must be a positive integer');
  if (typeof sha !== 'string' || !SHA_REGEX.test(sha))
    throw new BadRequestException('sha must be a 40-character hex string');
  if (typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 500)
    throw new BadRequestException('reason must be between 10 and 500 characters');
  return { evaluationId, repo, prNumber, sha, reason };
}

const validBody = {
  evaluationId: '00000000-0000-0000-0000-000000000001',
  repo: 'org/repo',
  prNumber: 42,
  sha: 'a'.repeat(40),
  reason: 'This is a valid reason for override',
};

describe('Override request validation', () => {
  it('accepts valid input', () => {
    expect(validateOverrideBody(validBody)).toEqual(validBody);
  });

  it('rejects invalid evaluationId', () => {
    expect(() => validateOverrideBody({ ...validBody, evaluationId: 'not-uuid' }))
      .toThrow(BadRequestException);
  });

  it('rejects empty repo', () => {
    expect(() => validateOverrideBody({ ...validBody, repo: '' }))
      .toThrow(BadRequestException);
  });

  it('rejects repo over 255 chars', () => {
    expect(() => validateOverrideBody({ ...validBody, repo: 'x'.repeat(256) }))
      .toThrow(BadRequestException);
  });

  it('rejects negative prNumber', () => {
    expect(() => validateOverrideBody({ ...validBody, prNumber: -1 }))
      .toThrow(BadRequestException);
  });

  it('rejects non-integer prNumber', () => {
    expect(() => validateOverrideBody({ ...validBody, prNumber: 1.5 }))
      .toThrow(BadRequestException);
  });

  it('rejects invalid sha', () => {
    expect(() => validateOverrideBody({ ...validBody, sha: 'short' }))
      .toThrow(BadRequestException);
  });

  it('rejects reason under 10 chars', () => {
    expect(() => validateOverrideBody({ ...validBody, reason: 'short' }))
      .toThrow(BadRequestException);
  });

  it('rejects reason over 500 chars', () => {
    expect(() => validateOverrideBody({ ...validBody, reason: 'x'.repeat(501) }))
      .toThrow(BadRequestException);
  });

  it('rejects whitespace-only reason under 10 trimmed chars', () => {
    expect(() => validateOverrideBody({ ...validBody, reason: '   abc   ' }))
      .toThrow(BadRequestException);
  });
});
