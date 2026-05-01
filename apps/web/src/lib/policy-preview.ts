import { CHECK_LABELS, OPERATOR_LABELS, ENFORCEMENT_LABELS } from './policy-labels';

interface Clause {
  provider: string;
  check: string;
  operator: string;
  value?: string | number | boolean;
}

interface PreviewConfig {
  type: string;
  conditions: { logic: string; conditions: Clause[] };
  enforcementLevel: string;
  repos: string[];
}

function describeCondition(clause: Clause): string {
  const checkLabel = CHECK_LABELS[clause.check]?.label ?? clause.check;
  const opLabel = OPERATOR_LABELS[clause.operator]?.label ?? clause.operator;

  if (['is_empty', 'is_not_empty'].includes(clause.operator)) {
    return `${checkLabel} ${opLabel}`;
  }

  const value = clause.value ?? '';
  return `${checkLabel} ${opLabel} ${value}`;
}

function describeEnforcement(level: string): string {
  switch (level) {
    case 'block': return 'it will be blocked from merging';
    case 'warn': return 'a warning will be posted but merge is allowed';
    case 'advisory': return 'it will be flagged for observation only';
    default: return 'it will be flagged';
  }
}

export function generatePolicyPreview(config: PreviewConfig): string {
  const { type, conditions, enforcementLevel, repos } = config;

  const target = type === 'pr' ? 'PR' : 'event';
  const repoPhrase = repos.length === 0
    ? 'all connected repos'
    : repos.length === 1
      ? repos[0]
      : repos.length <= 3
        ? `${repos.slice(0, -1).join(', ')} and ${repos[repos.length - 1]}`
        : `${repos.slice(0, 2).join(', ')} and ${repos.length - 2} more`;

  const parts: string[] = [];
  parts.push(`This policy checks every ${target} to ${repoPhrase}.`);

  if (conditions.conditions.length > 0) {
    const joiner = conditions.logic === 'and' ? ' and ' : ' or ';
    const conditionText = conditions.conditions
      .filter((c) => c.check && c.operator)
      .map(describeCondition)
      .join(joiner);

    if (conditionText) {
      parts.push(`If ${conditionText}, ${describeEnforcement(enforcementLevel)}.`);
    }
  }

  return parts.join(' ');
}
