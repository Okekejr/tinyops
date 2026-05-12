import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface IntegrationIssueProps {
  providerName: string;
  reason: string;
  affectedRuleCount: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
  isResend?: boolean;
}

export function IntegrationIssue({
  providerName,
  reason,
  affectedRuleCount,
  appUrl,
  unsubscribeUrl,
  isResend,
}: IntegrationIssueProps) {
  return (
    <Layout
      preview={`${providerName} connection needs attention.`}
      unsubscribeUrl={unsubscribeUrl}
      category="integration issues"
      isResend={isResend}
    >
      <StatusIndicator status="warning" label="Connection issue" />
      <Text style={text.h1}>{providerName} needs reconnection</Text>
      <Text style={text.body}>{reason}</Text>

      <DataCard>
        <InfoRow label="Integration" value={providerName} />
        <InfoRow label="Status" value="Disconnected" />
        <InfoRow label="Affected rules" value={`${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''}`} last />
      </DataCard>

      <CtaButton href={`${appUrl}/integrations`}>
        {`Reconnect ${providerName}`}
      </CtaButton>
    </Layout>
  );
}

IntegrationIssue.PreviewProps = {
  providerName: 'GitHub',
  reason: 'Your GitHub access token has expired. Rules depending on GitHub data will not execute until reconnected.',
  affectedRuleCount: 4,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies IntegrationIssueProps;

export default IntegrationIssue;
