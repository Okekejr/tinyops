import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CodeBlock } from '../components/code-block';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface PolicyEvaluationFailedProps {
  repo: string;
  prNumber: number;
  sha: string;
  errorMessage: string;
  retryAttempts: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function PolicyEvaluationFailed({
  repo,
  prNumber,
  sha,
  errorMessage,
  retryAttempts,
  appUrl,
  unsubscribeUrl,
}: PolicyEvaluationFailedProps) {
  return (
    <Layout
      preview={`Policy check failed: ${repo}#${prNumber}`}
      unsubscribeUrl={unsubscribeUrl}
      category="integration issues"
    >
      <StatusIndicator status="danger" label="Check failure" />
      <Text style={text.h1}>Policy check failed</Text>

      <Text style={text.body}>
        Policy evaluation for <strong>{repo}#{prNumber}</strong> failed after {retryAttempts} retries.
        This PR may merge without policy enforcement.
      </Text>

      <DataCard>
        <InfoRow label="Repository" value={repo} />
        <InfoRow label="PR" value={`#${prNumber}`} />
        <InfoRow label="Commit" value={sha} />
        <InfoRow label="Retries" value={`${retryAttempts} attempts`} last />
      </DataCard>

      <CodeBlock>{errorMessage.slice(0, 500)}</CodeBlock>

      <CtaButton href={`${appUrl}/settings?tab=webhooks&filter=evaluation_failed`}>
        View failed checks
      </CtaButton>
    </Layout>
  );
}

PolicyEvaluationFailed.PreviewProps = {
  repo: 'tinyops/api-gateway',
  prNumber: 142,
  sha: 'abc1234',
  errorMessage: 'GitHub API returned 503: Service Unavailable. All policy evaluations failed.',
  retryAttempts: 3,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies PolicyEvaluationFailedProps;

export default PolicyEvaluationFailed;
