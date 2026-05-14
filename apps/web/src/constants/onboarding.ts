import { POLICY_TEMPLATES } from '@tinyops/shared';

export const QUICK_START_TEMPLATE_IDS = ['require-review', 'require-tests', 'max-pr-size'] as const;

QUICK_START_TEMPLATE_IDS.forEach(id => {
  if (!POLICY_TEMPLATES.find(t => t.id === id)) {
    throw new Error(`Quick-start template "${id}" not found in POLICY_TEMPLATES`);
  }
});

export const SEGMENT_THRESHOLDS = {
  SOLO_DEV_MAX_REPOS: 3,
  SOLO_DEV_MAX_SUGGESTIONS: 4,
  ENTERPRISE_MIN_REPOS: 20,
} as const;
