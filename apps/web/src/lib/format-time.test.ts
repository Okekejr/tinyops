import { describe, it, expect } from 'vitest';
import { formatRelative, formatShort, formatFull, formatWithTime, formatTooltip, formatGroupLabel, formatRelativeFromEpoch } from './format-time';

describe('format-time', () => {
  describe('formatRelative', () => {
    it('returns "—" for null', () => {
      expect(formatRelative(null)).toBe('—');
    });

    it('returns "—" for undefined', () => {
      expect(formatRelative(undefined)).toBe('—');
    });

    it('returns "—" for empty string', () => {
      expect(formatRelative('')).toBe('—');
    });

    it('returns "—" for invalid date string', () => {
      expect(formatRelative('not-a-date')).toBe('—');
    });

    it('handles ISO string dates', () => {
      const recent = new Date(Date.now() - 30_000).toISOString();
      expect(formatRelative(recent)).toBe('just now');
    });

    it('handles Date objects', () => {
      const recent = new Date(Date.now() - 120_000);
      expect(formatRelative(recent)).toBe('2m ago');
    });

    it('handles numeric epoch timestamps', () => {
      const recent = Date.now() - 60_000;
      expect(formatRelative(recent)).toBe('1m ago');
    });

    it('handles epoch 0 as falsy (returns "—")', () => {
      expect(formatRelative(0)).toBe('—');
    });

    it('does not crash on any input type', () => {
      expect(() => formatRelative(null)).not.toThrow();
      expect(() => formatRelative(undefined)).not.toThrow();
      expect(() => formatRelative('')).not.toThrow();
      expect(() => formatRelative(0)).not.toThrow();
      expect(() => formatRelative(Date.now())).not.toThrow();
      expect(() => formatRelative(new Date())).not.toThrow();
      expect(() => formatRelative('2026-01-01')).not.toThrow();
      expect(() => formatRelative('garbage')).not.toThrow();
      // @ts-expect-error -- testing runtime safety for unexpected types
      expect(() => formatRelative({})).not.toThrow();
      // @ts-expect-error -- testing runtime safety for unexpected types
      expect(() => formatRelative([])).not.toThrow();
      // @ts-expect-error -- testing runtime safety for unexpected types
      expect(() => formatRelative(true)).not.toThrow();
    });
  });

  describe('formatRelativeFromEpoch', () => {
    it('returns null for null input', () => {
      expect(formatRelativeFromEpoch(null)).toBe(null);
    });

    it('returns null for 0', () => {
      expect(formatRelativeFromEpoch(0)).toBe(null);
    });

    it('returns null for negative', () => {
      expect(formatRelativeFromEpoch(-1)).toBe(null);
    });

    it('formats valid epoch', () => {
      const result = formatRelativeFromEpoch(Date.now() - 5000);
      expect(result).toBe('just now');
    });
  });

  describe('formatShort', () => {
    it('handles numeric epoch', () => {
      expect(() => formatShort(Date.now())).not.toThrow();
      expect(formatShort(Date.now())).toMatch(/\w+ \d+/);
    });

    it('handles string date', () => {
      expect(formatShort('2026-01-15')).toContain('Jan');
    });
  });

  describe('formatFull', () => {
    it('handles numeric epoch', () => {
      expect(() => formatFull(Date.now())).not.toThrow();
    });
  });

  describe('formatWithTime', () => {
    it('handles numeric epoch', () => {
      expect(() => formatWithTime(Date.now())).not.toThrow();
    });
  });

  describe('formatTooltip', () => {
    it('handles numeric epoch', () => {
      expect(() => formatTooltip(Date.now())).not.toThrow();
    });
  });

  describe('formatGroupLabel', () => {
    it('handles numeric epoch', () => {
      expect(() => formatGroupLabel(Date.now())).not.toThrow();
    });

    it('returns "Today" for today', () => {
      expect(formatGroupLabel(Date.now())).toBe('Today');
    });
  });
});
