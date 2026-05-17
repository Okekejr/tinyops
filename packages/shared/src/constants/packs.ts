import { PR_HEALTH_PACK_ID, PR_HEALTH_RULES } from './pr-health-pack';
import { COST_GUARD_PACK_ID, COST_GUARD_RULES } from './cost-guard-pack';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from './deploy-safety-pack';

export type PackCategory = 'pr-quality' | 'cost' | 'deploy-safety' | 'policy-checks';

export interface PackDefinition {
  id: string;
  name: string;
  category: PackCategory;
  description: string;
  requiredIntegrations: string[];
  optionalIntegrations: string[];
  liveRuleCount: number;
  optionalRuleCount: number;
  comingSoonCount: number;
  rules: Record<string, unknown>;
}

export const PACK_REGISTRY: Record<string, PackDefinition> = {
  [PR_HEALTH_PACK_ID]: {
    id: PR_HEALTH_PACK_ID,
    name: 'PR Health',
    category: 'pr-quality',
    description:
      'Catch stale PRs, oversized diffs, and missing tests before they pile up',
    requiredIntegrations: ['github'],
    optionalIntegrations: [],
    liveRuleCount: 3,
    optionalRuleCount: 0,
    comingSoonCount: 2,
    rules: PR_HEALTH_RULES,
  },
  [COST_GUARD_PACK_ID]: {
    id: COST_GUARD_PACK_ID,
    name: 'Cost Guard',
    category: 'cost',
    description: 'Get alerts before cloud bills surprise you',
    requiredIntegrations: ['vercel', 'slack'],
    optionalIntegrations: ['supabase'],
    liveRuleCount: 1,
    optionalRuleCount: 1,
    comingSoonCount: 1,
    rules: COST_GUARD_RULES,
  },
  [DEPLOY_SAFETY_PACK_ID]: {
    id: DEPLOY_SAFETY_PACK_ID,
    name: 'Deploy Safety',
    category: 'deploy-safety',
    description:
      'Stay informed on deploys and catch risky late-week pushes',
    requiredIntegrations: ['github', 'slack'],
    optionalIntegrations: ['vercel'],
    liveRuleCount: 1,
    optionalRuleCount: 1,
    comingSoonCount: 1,
    rules: DEPLOY_SAFETY_RULES,
  },
};

export const CATEGORIES: {
  id: PackCategory;
  label: string;
  icon: string;
}[] = [
  { id: 'pr-quality', label: 'PR Quality', icon: 'GitPullRequest' },
  { id: 'cost', label: 'Cost Alerts', icon: 'TrendingUp' },
  { id: 'deploy-safety', label: 'Deploy Safety', icon: 'Rocket' },
];
