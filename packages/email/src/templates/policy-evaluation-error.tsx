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
  errorBehavior?: 'auto_pass' | 'require_manual' | 'block';
  policyId?: string;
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
  errorBehavior,
  policyId,
}: PolicyEvaluationErrorProps) {
  return (
    <Layout
      preview={`Policy evaluation error: ${policyName} on ${repoName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="policy violations"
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
          value={
            errorBehavior === 'block'
              ? 'PR is blocked until policy evaluates successfully'
              : errorBehavior === 'require_manual'
                ? 'PR is awaiting manual team approval'
                : 'Auto-passed to keep PR unblocked'
          }
          last
        />
      </DataCard>

      <CodeBlock>{errorMessage.slice(0, 500)}</CodeBlock>

      <Text style={text.caption}>
        {errorBehavior === 'block'
          ? 'This policy is configured to block PRs when evaluation fails. To unblock: go to TinyOps → Overrides tab → approve the pending request. Or ask an admin to clear blocked PRs.'
          : errorBehavior === 'require_manual'
            ? 'This policy requires manual approval when evaluation fails. Go to TinyOps → Overrides tab to approve the pending request.'
            : 'This policy auto-passes during errors to keep PRs unblocked. You can change this in policy settings.'}
      </Text>

      <CtaButton href={policyId
        ? `${appUrl}/policies/${policyId}?tab=${errorBehavior === 'require_manual' ? 'overrides' : 'evaluations'}`
        : `${appUrl}/policies`
      }>
        {errorBehavior === 'require_manual' ? 'Approve or deny' : errorBehavior === 'block' ? 'Clear error blocks' : 'View policy'}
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
  errorBehavior: 'auto_pass',
  policyId: 'abc-123',
} satisfies PolicyEvaluationErrorProps;

export default PolicyEvaluationError;
