import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface IntegrationIssueProps {
  providerName: string;
  reason: string;
  affectedRuleCount: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function IntegrationIssue({
  providerName,
  reason,
  affectedRuleCount,
  appUrl,
  unsubscribeUrl,
}: IntegrationIssueProps) {
  return (
    <Layout
      preview={`${providerName} connection needs attention.`}
      unsubscribeUrl={unsubscribeUrl}
      category="integration issues"
    >
      <StatusIndicator status="warning" label="Connection issue" />
      <Text style={text.h1}>{providerName} needs reconnection</Text>
      <Text style={text.body}>{reason}</Text>

      <DataCard>
        <InfoRow label="Integration" value={providerName} />
        <Divider />
        <InfoRow label="Status" value="Disconnected" />
        <Divider />
        <InfoRow label="Affected rules" value={`${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''}`} />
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
