import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { MetricRow } from '../components/metric-row';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

interface TopIssue {
  title: string;
  repoName: string;
  daysOld?: number;
}

export interface LifecycleValueDemoProps {
  firstName: string;
  variant: string;
  state: {
    hasIntegration: boolean;
    integrationCount: number;
    activeRuleCount: number;
    executionCount: number;
    issuesFoundCount: number;
    topIssues: TopIssue[];
    usagePercent: number;
    memberCount: number;
  };
  appUrl: string;
  emailOrdinal: number;
  sequenceTotal: number;
  sequenceSubtitle: string;
  unsubscribeUrl?: string | null;
}

export function LifecycleValueDemo({
  firstName,
  variant,
  state,
  appUrl,
  emailOrdinal,
  sequenceTotal,
  sequenceSubtitle,
  unsubscribeUrl,
}: LifecycleValueDemoProps) {
  return (
    <Layout
      preview={variant === 'active_with_issues'
        ? `${state.issuesFoundCount} issues found across your repos this week.`
        : 'Your workspace activity summary for the week.'}
      unsubscribeUrl={unsubscribeUrl}
      category="Getting started sequence"
    >
      {variant === 'active_with_issues' && (
        <>
          <Text style={text.h1}>{state.issuesFoundCount} issues found in your repos</Text>
          <Text style={text.body}>
            Hey {firstName}, your rules caught some things worth reviewing this week.
          </Text>

          <MetricRow metrics={[
            { label: 'PRs Analyzed', value: String(state.executionCount) },
            { label: 'Issues Found', value: String(state.issuesFoundCount) },
            { label: 'Active Rules', value: String(state.activeRuleCount) },
          ]} />

          {state.topIssues.length > 0 && (
            <DataCard>
              {state.topIssues.map((issue, i) => (
                <InfoRow
                  key={i}
                  label={issue.repoName}
                  value={issue.title}
                  last={i === state.topIssues.length - 1}
                />
              ))}
            </DataCard>
          )}

          <CtaButton href={`${appUrl}/dashboard`}>View full report</CtaButton>
        </>
      )}

      {variant === 'active_no_issues' && (
        <>
          <Text style={text.h1}>Your workflow is clean</Text>
          <Text style={text.body}>
            Hey {firstName}, your rules ran {state.executionCount} times this week and everything looks good.
          </Text>

          <MetricRow metrics={[
            { label: 'PRs Analyzed', value: String(state.executionCount) },
            { label: 'Issues Found', value: '0' },
            { label: 'Active Rules', value: String(state.activeRuleCount) },
          ]} />

          <CtaButton href={`${appUrl}/dashboard`}>View dashboard</CtaButton>
        </>
      )}

      {variant === 'connected_no_executions' && (
        <>
          <Text style={text.h1}>Getting more from your rules</Text>
          <Text style={text.body}>
            Hey {firstName}, your GitHub connection is active. While your rules wait for the next PR,
            here are 3 things teams configure first:
          </Text>
          <Text style={text.body}>
            {'•'} Set a stale PR threshold (most teams use 3 days){'\n'}
            {'•'} Enable diff size alerts for PRs over 500 lines{'\n'}
            {'•'} Require test files in PRs that touch src/
          </Text>

          <CtaButton href={`${appUrl}/rules`}>Configure your rules</CtaButton>
        </>
      )}

      {variant === 'inactive' && (
        <>
          <Text style={text.h1}>What governance catches for teams like yours</Text>
          <Text style={text.body}>
            Hey {firstName}, here is what teams using TinyOps typically catch in their first week:
          </Text>

          <DataCard>
            <InfoRow label="acme/frontend" value="PR #142 open for 5 days with no review" />
            <InfoRow label="acme/api" value="PR #89 has 1,200 lines changed (above 500 limit)" />
            <InfoRow label="acme/infra" value="Deploy blocked: missing approval from platform team" last />
          </DataCard>

          <CtaButton href={`${appUrl}/integrations/github`}>Connect GitHub</CtaButton>
        </>
      )}

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Questions? Reply to this email.
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '8px 0 0 0' }}>
        Email {emailOrdinal} of {sequenceTotal} {'·'} {sequenceSubtitle}
      </Text>
    </Layout>
  );
}

LifecycleValueDemo.PreviewProps = {
  firstName: 'Emmanuel',
  variant: 'active_with_issues',
  state: {
    hasIntegration: true,
    integrationCount: 2,
    activeRuleCount: 4,
    executionCount: 23,
    issuesFoundCount: 7,
    topIssues: [
      { title: 'PR open 5+ days without review', repoName: 'frontend', daysOld: 2 },
      { title: 'Diff exceeds 800 lines', repoName: 'api', daysOld: 1 },
      { title: 'Missing test coverage', repoName: 'shared', daysOld: 3 },
    ],
    usagePercent: 16,
    memberCount: 3,
  },
  appUrl: 'https://tinyops.cc',
  emailOrdinal: 3,
  sequenceTotal: 5,
  sequenceSubtitle: 'Getting started',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123?c=onboarding',
} satisfies LifecycleValueDemoProps;

export default LifecycleValueDemo;
