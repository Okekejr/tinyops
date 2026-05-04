import { Text, Link, Section, Row, Column } from '@react-email/components';
import { Layout, type FrequencyOptions } from '../components/layout';
import { MetricRow } from '../components/metric-row';
import { DataCard } from '../components/data-card';
import { CtaButton } from '../components/cta-button';
import { text, colors } from '../components/styles';

interface Issue {
  title: string;
  detail: string;
  url?: string;
  severity?: string;
}

interface IssueGroup {
  label: string;
  severity: string;
  issues: Issue[];
}

interface Repo {
  name: string;
  healthPercent: number;
  prCount: number;
}

export interface PrHealthDigestProps {
  firstName: string;
  date: string;
  healthScore: number;
  mergedCount: number;
  issueCount: number;
  issues: Issue[];
  issueGroups?: IssueGroup[];
  overflowCount?: number;
  repos: Repo[];
  appUrl: string;
  unsubscribeUrl?: string | null;
  orgName?: string;
  roleName?: string;
  frequencyOptions?: FrequencyOptions | null;
}

const SEVERITY_DOT_COLORS: Record<string, string> = {
  danger: '#ef4444',
  warning: '#f59e0b',
  info: '#60a5fa',
  success: '#34d399',
};

function scoreColor(score: number) {
  if (score >= 90) return colors.success;
  if (score >= 70) return colors.warning;
  return colors.danger;
}

function scoreSeverity(score: number): 'danger' | 'warning' | 'info' {
  if (score < 60) return 'danger';
  if (score < 80) return 'warning';
  return 'info';
}

function IssueRow({ issue, index }: { issue: Issue; index: number }) {
  const dotColor = SEVERITY_DOT_COLORS[issue.severity ?? 'warning'] ?? SEVERITY_DOT_COLORS.warning;
  return (
    <Row key={index} style={{ marginBottom: '12px' }}>
      <Column style={{ width: '16px', verticalAlign: 'top', paddingTop: '4px' }}>
        <Text style={{ margin: 0, fontSize: '10px', lineHeight: '22px', color: dotColor }}>
          {'●'}
        </Text>
      </Column>
      <Column style={{ paddingLeft: '4px' }}>
        <Text style={{ ...text.bodySmall, margin: 0, lineHeight: '22px' }}>
          {issue.url ? (
            <Link
              href={issue.url}
              style={{
                color: colors.accentText,
                textDecoration: 'underline',
                display: 'inline-block',
                padding: '4px 0',
              }}
            >
              {issue.title}
            </Link>
          ) : (
            <span style={{ color: colors.textPrimary }}>{issue.title}</span>
          )}
          {issue.detail && (
            <>
              {' · '}
              <span style={{ color: colors.textSecondary }}>
                {issue.detail}
              </span>
            </>
          )}
        </Text>
      </Column>
    </Row>
  );
}

function IssuesSection({
  issues,
  issueGroups,
  healthScore,
  overflowCount,
  appUrl,
}: {
  issues: Issue[];
  issueGroups?: IssueGroup[];
  healthScore: number;
  overflowCount?: number;
  appUrl: string;
}) {
  const severity = scoreSeverity(healthScore);
  const borderColor = severity === 'danger' ? colors.danger : severity === 'warning' ? colors.warning : colors.border;
  const bgColor = severity === 'danger' ? colors.dangerBg : severity === 'warning' ? colors.warningBg : 'transparent';
  const titleColor = severity === 'danger' ? colors.danger : severity === 'warning' ? colors.warning : colors.textSecondary;
  const icon = severity === 'danger' ? '✕' : '⚠';

  const hasGroups = (issueGroups ?? []).length > 0;

  return (
    <Section style={{
      margin: '24px 0',
      padding: '16px 20px',
      borderRadius: '8px',
      border: `1px solid ${borderColor}`,
      backgroundColor: bgColor,
    }}>
      <Text style={{ ...text.h3, margin: '0 0 12px 0', color: titleColor }}>
        {icon}{'  '}
        {issues.length} issue{issues.length !== 1 ? 's' : ''} need attention
      </Text>

      {hasGroups
        ? issueGroups!.map((group, gi) => {
            const maxPerGroup = issueGroups!.length >= 3 ? 2 : group.issues.length;
            const displayItems = group.issues.slice(0, maxPerGroup);
            const groupOverflow = group.issues.length - maxPerGroup;
            return (
              <Section key={gi} style={{ marginBottom: gi < issueGroups!.length - 1 ? '16px' : '0' }}>
                <Text style={{
                  ...text.bodySmall,
                  margin: '0 0 8px 0',
                  fontWeight: 500,
                  color: SEVERITY_DOT_COLORS[group.severity] ?? colors.textSecondary,
                }}>
                  {group.label} ({group.issues.length})
                </Text>
                {displayItems.map((issue, i) => (
                  <IssueRow key={i} issue={issue} index={i} />
                ))}
                {groupOverflow > 0 && (
                  <Text style={{ ...text.caption, margin: '4px 0 0 16px' }}>
                    +{groupOverflow} more
                  </Text>
                )}
              </Section>
            );
          })
        : issues.map((issue, i) => (
            <IssueRow key={i} issue={issue} index={i} />
          ))
      }

      {(overflowCount ?? 0) > 0 && (
        <Text style={{ ...text.caption, margin: '4px 0 0 0' }}>
          <Link
            href={`${appUrl}/dashboard/pr-health`}
            style={{ color: colors.accentText, textDecoration: 'underline' }}
          >
            Plus {overflowCount} more. View all in dashboard
          </Link>
        </Text>
      )}
    </Section>
  );
}

export function PrHealthDigest({
  firstName,
  date,
  healthScore,
  mergedCount,
  issueCount,
  issues,
  issueGroups,
  overflowCount,
  repos,
  appUrl,
  unsubscribeUrl,
  orgName,
  roleName,
  frequencyOptions,
}: PrHealthDigestProps) {
  return (
    <Layout
      preview={`${healthScore}% health score. ${issueCount} issue${issueCount !== 1 ? 's' : ''} detected.`}
      unsubscribeUrl={unsubscribeUrl}
      category="PR Health digest"
      orgName={orgName}
      roleName={roleName}
      frequencyOptions={frequencyOptions}
    >
      <Text style={text.h1}>Daily PR Health Digest</Text>
      <Text style={{ ...text.label, margin: '0 0 24px 0' }}>{date}</Text>

      <MetricRow
        metrics={[
          { value: `${healthScore}%`, label: 'Health', color: scoreColor(healthScore) },
          { value: String(mergedCount), label: 'Merged' },
          { value: String(issueCount), label: 'Issues', color: issueCount > 0 ? colors.warning : colors.success },
        ]}
      />

      {issues.length > 0 && (
        <IssuesSection
          issues={issues}
          issueGroups={issueGroups}
          healthScore={healthScore}
          overflowCount={overflowCount}
          appUrl={appUrl}
        />
      )}

      {issues.length === 0 && (
        <Section style={{
          margin: '24px 0',
          padding: '16px 20px',
          borderRadius: '8px',
          border: `1px solid ${colors.success}`,
          backgroundColor: colors.successBg,
        }}>
          <Text style={{ ...text.body, margin: 0, color: colors.success }}>
            All clear. {mergedCount} PR{mergedCount !== 1 ? 's' : ''} merged, 0 issues detected. Your team is shipping clean.
          </Text>
        </Section>
      )}

      {repos.length > 0 && (
        <>
          <Text style={{ ...text.h3, margin: '24px 0 12px 0' }}>Top repositories</Text>
          <DataCard>
            {repos.map((repo, i) => (
              <Section key={i} style={{ padding: '8px 0' }}>
                <Text style={{ ...text.body, margin: '0', fontWeight: 500 }}>
                  <span style={{ color: scoreColor(repo.healthPercent), fontSize: '8px' }}>●</span>
                  {'  '}
                  {repo.name}
                </Text>
                <Text style={{ ...text.caption, margin: '2px 0 0 0' }}>
                  {repo.healthPercent}% health · {repo.prCount} PRs merged
                </Text>
              </Section>
            ))}
          </DataCard>
        </>
      )}

      <CtaButton href={`${appUrl}/dashboard/pr-health`}>
        View full report
      </CtaButton>
    </Layout>
  );
}

PrHealthDigest.PreviewProps = {
  firstName: 'Emmanuel',
  date: 'April 30, 2026',
  healthScore: 84,
  mergedCount: 12,
  issueCount: 3,
  issues: [
    { title: 'PR #42 has been open for 6 days', detail: 'tinyops/api-gateway by alice', url: 'https://github.com/tinyops/api-gateway/pull/42', severity: 'danger' },
    { title: 'PR #56 has 847 lines changed', detail: 'Consider splitting by bob', url: 'https://github.com/tinyops/web/pull/56', severity: 'warning' },
    { title: 'PR #38 has no test files changed', detail: 'tinyops/shared by carol', url: 'https://github.com/tinyops/shared/pull/38', severity: 'warning' },
  ],
  issueGroups: [
    {
      label: 'Stale PRs',
      severity: 'danger',
      issues: [
        { title: 'PR #42 has been open for 6 days', detail: 'tinyops/api-gateway by alice', url: 'https://github.com/tinyops/api-gateway/pull/42', severity: 'danger' },
      ],
    },
    {
      label: 'Oversized PRs',
      severity: 'warning',
      issues: [
        { title: 'PR #56 has 847 lines changed', detail: 'Consider splitting by bob', url: 'https://github.com/tinyops/web/pull/56', severity: 'warning' },
      ],
    },
    {
      label: 'Missing Tests',
      severity: 'warning',
      issues: [
        { title: 'PR #38 has no test files changed', detail: 'tinyops/shared by carol', url: 'https://github.com/tinyops/shared/pull/38', severity: 'warning' },
      ],
    },
  ],
  overflowCount: 0,
  repos: [
    { name: 'api-gateway', healthPercent: 100, prCount: 4 },
    { name: 'web-dashboard', healthPercent: 82, prCount: 5 },
    { name: 'auth-service', healthPercent: 71, prCount: 3 },
  ],
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
  orgName: 'TinyOps Inc',
  roleName: 'member',
  frequencyOptions: {
    current: 'daily_digest' as const,
    immediateUrl: 'https://api.tinyops.cc/api/unsubscribe/abc123/category/pr_health/frequency/immediate',
    digestUrl: 'https://api.tinyops.cc/api/unsubscribe/abc123/category/pr_health/frequency/daily_digest',
    disableUrl: 'https://api.tinyops.cc/api/unsubscribe/abc123/category/pr_health',
  },
} satisfies PrHealthDigestProps;

export default PrHealthDigest;
