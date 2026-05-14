import type { SuggestionCategory } from '../types/suggestions';

export const SUGGESTION_LIMITS = {
  MAX_NEW_PER_SCAN: 5,
  MAX_SURFACED_PER_WEEK_PER_ORG: 10,
  MIN_CONFIDENCE: 15,
  EXPIRY_DAYS: 30,
  SNOOZE_OPTIONS: [7, 14, 30] as const,
  CONFIDENCE_TIERS: {
    HIGH: { min: 75, label: 'Recommended', description: 'Clear evidence found in your data' },
    MEDIUM: { min: 50, label: 'Worth investigating', description: 'Some signals detected, may need more data' },
    LOW: { min: 15, label: 'Early signal', description: 'We noticed something but need more data to confirm', guidance: 'Check back after next scan for stronger evidence' },
  },
  CATEGORY_INFO: {
    problem: { label: 'Problem detected', description: 'Something is going wrong now', tint: 'danger' as const },
    optimization: { label: 'Optimization', description: 'A way to improve your workflow', tint: 'accent' as const },
    cleanup: { label: 'Cleanup', description: 'Housekeeping you can handle when you have time', tint: 'neutral' as const },
  },
} as const;

export const SUGGESTION_CATEGORIES: Record<SuggestionCategory, { label: string; tint: string }> = Object.fromEntries(
  Object.entries(SUGGESTION_LIMITS.CATEGORY_INFO).map(([k, v]) => [k, { label: v.label, tint: v.tint }]),
) as Record<SuggestionCategory, { label: string; tint: string }>;

export const CATEGORY_WEIGHTS = { problem: 3, optimization: 2, cleanup: 1 } as const;

export type ScanFrequency = 'onboard_only' | 'weekly' | 'daily' | 'hourly';
