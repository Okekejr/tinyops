import { parseConditionConfig, parseActionConfig } from '@tinyops/shared';
import type { ScoreFactor, ScoreFactorId, ScoreImprovement, ScoreLabel, ScoreMeta } from '@tinyops/shared';

export const KNOWN_POLICY_TYPES = ['pr', 'deploy', 'org'] as const;

const ENFORCEMENT_WEIGHTS: Record<string, number> = { block: 1.0, warn: 0.5, advisory: 0.2 };
const COLD_START_THRESHOLD = 10;
const PASS_RATE_TARGET = 0.95;

const FACTOR_DEFS: { id: ScoreFactorId; label: string; description: string; baseMax: number }[] = [
  { id: 'activeRules', label: 'Active Rules', description: 'How many of your available rules are enabled?', baseMax: 30 },
  { id: 'repoCoverage', label: 'Repo Coverage', description: 'Are your repos being watched?', baseMax: 25 },
  { id: 'enforcementStrength', label: 'Enforcement Strength', description: 'How strong are your enforcement levels?', baseMax: 20 },
  { id: 'passRate', label: 'Pass Rate', description: 'Are your rules actually catching issues?', baseMax: 15 },
  { id: 'policyDiversity', label: 'Policy Diversity', description: 'Do you use different types of policies?', baseMax: 10 },
  { id: 'infrastructureHealth', label: 'Infrastructure Health', description: 'Are all infrastructure services operating normally?', baseMax: 6 },
];

export interface RuleInput {
  id: string;
  name: string;
  enabled: boolean | null;
  packId: string | null;
  conditionConfig: unknown;
  actionConfig: unknown;
}

export interface PolicyInput {
  id: unknown;
  name: string;
  enforcementLevel: string;
  evaluationCount: number | null;
  passCount: number | null;
  failCount: number | null;
  repos: unknown;
  type: string;
  isActive: boolean | null;
}

export interface PackInput {
  id: string;
  liveRuleCount: number;
}

export interface ProtectionScoreResult {
  protectionScore: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
}

export function calculateProtectionScore(
  allPackRules: RuleInput[],
  orgPolicies: PolicyInput[],
  packs: PackInput[],
): ProtectionScoreResult {
  const activePolicies = orgPolicies.filter((p) => p.isActive);
  const totalEvaluations = orgPolicies.reduce((sum, p) => sum + (p.evaluationCount ?? 0), 0);
  const isWarmingUp = totalEvaluations < COLD_START_THRESHOLD;

  const totalPossibleRules = packs.reduce((sum, p) => sum + p.liveRuleCount, 0);
  const enabledRules = allPackRules.filter((r) => r.enabled);

  const activeRulesEarned = totalPossibleRules > 0
    ? (enabledRules.length / totalPossibleRules) * 30
    : 0;

  const protectedRepos = new Set<string>();
  for (const rule of allPackRules) {
    const ccResult = parseConditionConfig(rule.conditionConfig, { ruleId: rule.id });
    const acResult = parseActionConfig(rule.actionConfig, { ruleId: rule.id });
    if (ccResult.success && ccResult.data.repo) protectedRepos.add(ccResult.data.repo);
    if (acResult.success && acResult.data.repo) protectedRepos.add(acResult.data.repo);
  }
  for (const policy of orgPolicies) {
    const repos = policy.repos as string[] | null;
    if (Array.isArray(repos)) {
      for (const repo of repos) {
        if (typeof repo === 'string' && repo) protectedRepos.add(repo);
      }
    }
  }
  const repoCoverageEarned = protectedRepos.size > 0 ? 25 : 0;

  let enforcementEarned = 0;
  if (activePolicies.length > 0) {
    const weightedSum = activePolicies.reduce((sum, p) => {
      return sum + (ENFORCEMENT_WEIGHTS[p.enforcementLevel] ?? 0.2);
    }, 0);
    enforcementEarned = (weightedSum / activePolicies.length) * 20;
  }

  const totalPasses = orgPolicies.reduce((sum, p) => sum + (p.passCount ?? 0), 0);
  let passRateEarned = 0;
  if (!isWarmingUp && totalEvaluations > 0) {
    const passRate = totalPasses / totalEvaluations;
    passRateEarned = Math.min((passRate / PASS_RATE_TARGET) * 15, 15);
  }

  const usedTypes = new Set(activePolicies.map((p) => p.type));
  const policyDiversityEarned = (usedTypes.size / KNOWN_POLICY_TYPES.length) * 10;

  const rawEarned: Record<ScoreFactorId, number> = {
    activeRules: activeRulesEarned,
    repoCoverage: repoCoverageEarned,
    enforcementStrength: enforcementEarned,
    passRate: passRateEarned,
    policyDiversity: policyDiversityEarned,
    infrastructureHealth: 6,
  };

  const scoreFactors: ScoreFactor[] = [];
  if (isWarmingUp) {
    const remainingMax = 85;
    for (const def of FACTOR_DEFS) {
      if (def.id === 'passRate') continue;
      const adjustedMax = def.baseMax + (15 * def.baseMax / remainingMax);
      const scale = adjustedMax / def.baseMax;
      const earned = Math.min(rawEarned[def.id] * scale, adjustedMax);
      scoreFactors.push({
        id: def.id,
        label: def.label,
        description: def.description,
        earned: Math.round(earned * 10) / 10,
        max: Math.round(adjustedMax * 10) / 10,
        detail: getFactorDetail(def.id, rawEarned[def.id], def.baseMax, enabledRules.length, totalPossibleRules, protectedRepos.size, activePolicies, usedTypes.size),
      });
    }
  } else {
    for (const def of FACTOR_DEFS) {
      scoreFactors.push({
        id: def.id,
        label: def.label,
        description: def.description,
        earned: Math.round(rawEarned[def.id] * 10) / 10,
        max: def.baseMax,
        detail: getFactorDetail(def.id, rawEarned[def.id], def.baseMax, enabledRules.length, totalPossibleRules, protectedRepos.size, activePolicies, usedTypes.size),
      });
    }
  }

  const protectionScore = Math.max(0, Math.min(100, Math.round(scoreFactors.reduce((sum, f) => sum + f.earned, 0))));

  const scoreLabel: ScoreLabel = protectionScore <= 30
    ? 'Getting Started'
    : protectionScore <= 60
      ? 'Building Coverage'
      : protectionScore <= 85
        ? 'Well Protected'
        : 'Locked Down';

  const scoreMeta: ScoreMeta = { totalEvaluations, isWarmingUp, scoreLabel };

  const improvements = generateImprovements(
    scoreFactors,
    allPackRules,
    packs,
    activePolicies,
    usedTypes,
    protectedRepos.size,
    isWarmingUp,
  );

  return { protectionScore, scoreFactors, improvements, scoreMeta };
}

function getFactorDetail(
  id: ScoreFactorId,
  earned: number,
  max: number,
  enabledRuleCount: number,
  totalRuleCount: number,
  repoCount: number,
  activePolicies: { enforcementLevel: string }[],
  usedTypeCount: number,
): string {
  switch (id) {
    case 'activeRules':
      return `${enabledRuleCount} of ${totalRuleCount} rules enabled`;
    case 'repoCoverage':
      return repoCount > 0 ? `${repoCount} repo${repoCount !== 1 ? 's' : ''} protected` : 'No repos covered yet';
    case 'enforcementStrength': {
      const blockCount = activePolicies.filter((p) => p.enforcementLevel === 'block').length;
      return activePolicies.length > 0
        ? `${blockCount} of ${activePolicies.length} policies use blocking enforcement`
        : 'No active policies';
    }
    case 'passRate':
      return earned >= max ? 'Pass rate meets target' : 'Pass rate below 95% target';
    case 'policyDiversity':
      return `${usedTypeCount} of ${KNOWN_POLICY_TYPES.length} policy types in use`;
    case 'infrastructureHealth':
      return earned >= max ? 'All infrastructure healthy' : 'Rate limiting using backup method';
  }
}

export function generateImprovements(
  scoreFactors: ScoreFactor[],
  allPackRules: RuleInput[],
  packs: PackInput[],
  activePolicies: PolicyInput[],
  usedTypes: Set<string>,
  repoCount: number,
  isWarmingUp: boolean,
): ScoreImprovement[] {
  const improvements: ScoreImprovement[] = [];

  for (const factor of scoreFactors) {
    if (factor.earned >= factor.max) continue;
    const gap = factor.max - factor.earned;

    switch (factor.id) {
      case 'activeRules': {
        const disabledRules = allPackRules.filter((r) => !r.enabled && r.packId);
        for (const rule of disabledRules.slice(0, 2)) {
          const pointsPerRule = factor.max / Math.max(packs.reduce((s, p) => s + p.liveRuleCount, 0), 1);
          improvements.push({
            id: `enable-rule-${rule.id}`,
            points: Math.round(pointsPerRule),
            title: `Enable ${rule.name}`,
            description: 'Activate this rule to strengthen your protection',
            actionHref: `/rules/${rule.id}`,
            category: 'policy',
            dismissible: true,
          });
        }
        break;
      }
      case 'repoCoverage': {
        if (repoCount === 0) {
          improvements.push({
            id: 'add-repo-coverage',
            points: Math.round(gap),
            title: 'Add a repo to your first policy',
            description: 'Connect a repository to start protecting your code',
            actionHref: '/policies/new',
            category: 'coverage',
            dismissible: true,
          });
        }
        break;
      }
      case 'enforcementStrength': {
        const advisoryPolicies = activePolicies.filter((p) => p.enforcementLevel === 'advisory');
        for (const policy of advisoryPolicies.slice(0, 2)) {
          const pointsPerUpgrade = gap / Math.max(advisoryPolicies.length, 1);
          improvements.push({
            id: `upgrade-enforcement-${policy.id}`,
            points: Math.round(pointsPerUpgrade),
            title: `Upgrade "${policy.name}" to blocking`,
            description: 'Stronger enforcement catches issues before they merge',
            actionHref: `/policies/${policy.id}`,
            category: 'enforcement',
            dismissible: true,
          });
        }
        break;
      }
      case 'passRate': {
        if (!isWarmingUp) {
          improvements.push({
            id: 'improve-pass-rate',
            points: Math.round(gap),
            title: 'Review failing evaluations',
            description: 'Check which policies are failing and adjust conditions',
            actionHref: '/dashboard/analytics',
            category: 'policy',
            dismissible: true,
          });
        }
        break;
      }
      case 'policyDiversity': {
        for (const policyType of KNOWN_POLICY_TYPES) {
          if (usedTypes.has(policyType)) continue;
          const pointsPerType = factor.max / KNOWN_POLICY_TYPES.length;
          improvements.push({
            id: `add-${policyType}-policy`,
            points: Math.round(pointsPerType),
            title: `Create a ${policyType} policy`,
            description: `Diversify your protection with a ${policyType} policy`,
            actionHref: `/policies/new?type=${policyType}`,
            category: 'diversity',
            dismissible: true,
          });
        }
        break;
      }
    }
  }

  return improvements
    .sort((a, b) => b.points - a.points)
    .slice(0, 5);
}
