import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { validate } from './validate';
import { AppException } from './app-exception';

describe('validate', () => {
  const schema = z.object({
    name: z.string().min(1),
    age: z.number().int().positive(),
  });

  it('returns parsed data on valid input', () => {
    const result = validate(schema, { name: 'Alice', age: 30 });
    expect(result).toEqual({ name: 'Alice', age: 30 });
  });

  it('throws AppException with VALIDATION_FAILED code on invalid input', () => {
    try {
      validate(schema, { name: '', age: -1 });
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(AppException);
      const appErr = err as AppException;
      expect(appErr.code).toBe('VALIDATION_FAILED');
      expect(appErr.getStatus()).toBe(400);
      expect(appErr.message).toBe('Validation failed');
    }
  });

  it('includes field-level errors in details.fields', () => {
    try {
      validate(schema, { name: '', age: -1 });
      expect.fail('should have thrown');
    } catch (err) {
      const appErr = err as AppException;
      const fields = (appErr.errorDetails as { fields: Record<string, string> }).fields;
      expect(fields.name).toBeDefined();
      expect(fields.age).toBeDefined();
    }
  });

  it('uses _root for root-level errors', () => {
    const rootSchema = z.string().min(1);
    try {
      validate(rootSchema, '');
      expect.fail('should have thrown');
    } catch (err) {
      const appErr = err as AppException;
      const fields = (appErr.errorDetails as { fields: Record<string, string> }).fields;
      expect(fields._root).toBeDefined();
    }
  });
});
