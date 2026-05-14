import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CodeBlock } from '../components/code-block';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface PolicyEvaluationErrorProps {
  severity: 'warning' | 'danger';
  policyName: string;
  repoName: string;
  prNumber: number;
  errorMessage: string;
  failedCount: number;
  attemptedCount: number;
  isCritical: boolean;
  appUrl: string;
  unsubscribeUrl?: string | null;
  isResend?: boolean;
}

export function PolicyEvaluationError({
  severity,
  policyName,
  repoName,
  prNumber,
  errorMessage,
  failedCount,
  attemptedCount,
  isCritical,
  appUrl,
  unsubscribeUrl,
  isResend,
}: PolicyEvaluationErrorProps) {
  return (
    <Layout
      preview={`Policy evaluation error: ${policyName} on ${repoName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="policy violations"
      isResend={isResend}
    >
      <StatusIndicator
        status={severity}
        label={isCritical ? 'Enforcement degraded' : 'Evaluation error'}
      />
      <Text style={text.h1}>
        {isCritical
          ? `${failedCount} of ${attemptedCount} policy checks failed`
          : 'Policy could not evaluate'}
      </Text>

      <DataCard>
        <InfoRow label="Policy" value={policyName} />
        <InfoRow label="Repository" value={repoName} />
        <InfoRow label="PR" value={`#${prNumber}`} />
        <InfoRow
          label="Status"
          value="Auto-passed to keep PR unblocked"
          last
        />
      </DataCard>

      <CodeBlock>{errorMessage.slice(0, 500)}</CodeBlock>

      <Text style={text.caption}>
        Policies auto-pass during errors to keep PRs unblocked. Configurable fail-closed enforcement is coming soon.
      </Text>

      <CtaButton href={`${appUrl}/policies`}>
        View policy health
      </CtaButton>
    </Layout>
  );
}

PolicyEvaluationError.PreviewProps = {
  severity: 'warning',
  policyName: 'Require 2 reviewers',
  repoName: 'tinyops/api',
  prNumber: 87,
  errorMessage: 'GitHub API rate limit exceeded. Request was throttled.',
  failedCount: 1,
  attemptedCount: 4,
  isCritical: false,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies PolicyEvaluationErrorProps;

export default PolicyEvaluationError;
