import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CodeBlock } from '../components/code-block';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface RuleAlertProps {
  ruleName: string;
  errorMessage: string;
  failedAt: string;
  failureCount: number;
  circuitBreakerTripped: boolean;
  ruleId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function RuleAlert({
  ruleName,
  errorMessage,
  failedAt,
  failureCount,
  circuitBreakerTripped,
  ruleId,
  appUrl,
  unsubscribeUrl,
}: RuleAlertProps) {
  return (
    <Layout
      preview={`Rule "${ruleName}" failed${circuitBreakerTripped ? ' and was auto-disabled' : ''}.`}
      unsubscribeUrl={unsubscribeUrl}
      category="rule alerts"
    >
      <StatusIndicator status="danger" label="Rule failure" />
      <Text style={text.h1}>Your rule stopped working</Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <Divider />
        <InfoRow label="Failed at" value={failedAt} />
        <Divider />
        <InfoRow label="Failure count" value={String(failureCount)} />
      </DataCard>

      <CodeBlock>{errorMessage.slice(0, 500)}</CodeBlock>

      {circuitBreakerTripped && (
        <AlertBox severity="danger" title="Circuit breaker tripped">
          This rule has been automatically disabled due to repeated failures.
          Fix the underlying issue and re-enable it from the rule editor.
        </AlertBox>
      )}

      <CtaButton href={`${appUrl}/rules/${ruleId}`}>View rule</CtaButton>
    </Layout>
  );
}

RuleAlert.PreviewProps = {
  ruleName: 'Auto-scale staging on PR merge',
  errorMessage: 'Error: Connection timeout after 5000ms\n  at VercelProvider.fetchData\n  at executeCondition',
  failedAt: 'Apr 30, 2026 at 4:12 PM PST',
  failureCount: 8,
  circuitBreakerTripped: true,
  ruleId: 'rule_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies RuleAlertProps;

export default RuleAlert;
