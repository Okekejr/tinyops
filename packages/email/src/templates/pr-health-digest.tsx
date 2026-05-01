import { Text, Link, Section } from '@react-email/components';
import { Layout } from '../components/layout';
import { MetricRow } from '../components/metric-row';
import { DataCard } from '../components/data-card';
import { AlertBox } from '../components/alert-box';
import { StatusIndicator } from '../components/status-indicator';
import { CtaButton } from '../components/cta-button';
import { text, colors } from '../components/styles';

interface Issue {
  title: string;
  detail: string;
  url?: string;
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
  repos: Repo[];
  appUrl: string;
  unsubscribeUrl?: string | null;
}

function scoreColor(score: number) {
  if (score >= 90) return colors.success;
  if (score >= 70) return colors.warning;
  return colors.danger;
}

export function PrHealthDigest({
  firstName,
  date,
  healthScore,
  mergedCount,
  issueCount,
  issues,
  repos,
  appUrl,
  unsubscribeUrl,
}: PrHealthDigestProps) {
  return (
    <Layout
      preview={`${healthScore}% health score. ${issueCount} issue${issueCount !== 1 ? 's' : ''} detected.`}
      unsubscribeUrl={unsubscribeUrl}
      category="PR Health digest"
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
        <AlertBox severity="warning" title={`${issues.length} issue${issues.length !== 1 ? 's' : ''} need attention`}>
          {issues.slice(0, 5).map((issue, i) => (
            <span key={i}>
              {issue.url ? (
                <Link href={issue.url} style={{ color: colors.accentText, textDecoration: 'underline' }}>
                  {issue.title}
                </Link>
              ) : (
                issue.title
              )}
              {issue.detail && ` — ${issue.detail}`}
              {i < Math.min(issues.length, 5) - 1 && '\n'}
            </span>
          ))}
        </AlertBox>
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
    { title: 'PR #42 has been open for 6 days', detail: 'tinyops/api-gateway', url: 'https://github.com/tinyops/api-gateway/pull/42' },
    { title: 'PR #56 has 847 lines changed', detail: 'Consider splitting', url: 'https://github.com/tinyops/web/pull/56' },
    { title: 'PR #38 has no test files changed', detail: 'tinyops/shared', url: 'https://github.com/tinyops/shared/pull/38' },
  ],
  repos: [
    { name: 'api-gateway', healthPercent: 100, prCount: 4 },
    { name: 'web-dashboard', healthPercent: 82, prCount: 5 },
    { name: 'auth-service', healthPercent: 71, prCount: 3 },
  ],
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies PrHealthDigestProps;

export default PrHealthDigest;
