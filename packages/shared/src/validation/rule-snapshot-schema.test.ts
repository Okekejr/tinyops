import { describe, it, expect } from 'vitest';
import { ruleSnapshotSchema } from './rule-snapshot-schema';

describe('ruleSnapshotSchema', () => {
  it('validates a complete snapshot', () => {
    const result = ruleSnapshotSchema.safeParse({
      name: 'Deploy Rule',
      mode: 'live',
      yamlSource: 'steps:\n  - check: true',
    });
    expect(result.success).toBe(true);
  });

  it('validates a minimal snapshot (name only)', () => {
    const result = ruleSnapshotSchema.safeParse({ name: 'Test' });
    expect(result.success).toBe(true);
  });

  it('validates snapshot with executionError', () => {
    const result = ruleSnapshotSchema.safeParse({
      name: 'Rule',
      executionError: 'Something went wrong',
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing name', () => {
    const result = ruleSnapshotSchema.safeParse({ mode: 'live' });
    expect(result.success).toBe(false);
  });

  it('rejects empty name', () => {
    const result = ruleSnapshotSchema.safeParse({ name: '' });
    expect(result.success).toBe(false);
  });

  it('rejects null', () => {
    const result = ruleSnapshotSchema.safeParse(null);
    expect(result.success).toBe(false);
  });

  it('rejects string input', () => {
    const result = ruleSnapshotSchema.safeParse('corrupted');
    expect(result.success).toBe(false);
  });

  it('rejects empty object', () => {
    const result = ruleSnapshotSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});
