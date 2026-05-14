import { describe, it, expect } from 'vitest';
import { paginationSchema, limitOffsetSchema } from './pagination-schema';

describe('paginationSchema', () => {
  it('parses valid numeric strings', () => {
    const result = paginationSchema.safeParse({ page: '3', pageSize: '10' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(3);
      expect(result.data.pageSize).toBe(10);
    }
  });

  it('falls back to defaults for non-numeric strings', () => {
    const result = paginationSchema.safeParse({ page: 'abc', pageSize: 'xyz' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });

  it('falls back to defaults for negative numbers', () => {
    const result = paginationSchema.safeParse({ page: -5, pageSize: -1 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });

  it('falls back to defaults for empty strings', () => {
    const result = paginationSchema.safeParse({ page: '', pageSize: '' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });

  it('clamps pageSize to 100 for values exceeding max', () => {
    const result = paginationSchema.safeParse({ page: 1, pageSize: 200 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(100);
    }
  });

  it('falls back pageSize to default for non-numeric input', () => {
    const result = paginationSchema.safeParse({ page: 1, pageSize: 'abc' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.pageSize).toBe(20);
    }
  });

  it('falls back to defaults for zero', () => {
    const result = paginationSchema.safeParse({ page: 0, pageSize: 0 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });

  it('falls back to defaults for undefined values', () => {
    const result = paginationSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });
});

describe('limitOffsetSchema', () => {
  it('parses valid values', () => {
    const result = limitOffsetSchema.safeParse({ limit: '50', offset: '10' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(50);
      expect(result.data.offset).toBe(10);
    }
  });

  it('falls back to defaults for invalid values', () => {
    const result = limitOffsetSchema.safeParse({ limit: 'abc', offset: 'xyz' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(50);
      expect(result.data.offset).toBe(0);
    }
  });

  it('clamps limit to 100 for values exceeding max', () => {
    const result = limitOffsetSchema.safeParse({ limit: 500 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(100);
    }
  });

  it('falls back limit to 50 for non-numeric input', () => {
    const result = limitOffsetSchema.safeParse({ limit: 'abc' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(50);
    }
  });
});
