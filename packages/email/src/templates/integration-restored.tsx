import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface IntegrationRestoredProps {
  providerName: string;
  restoredAt: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function IntegrationRestored({
  providerName,
  restoredAt,
  appUrl,
  unsubscribeUrl,
}: IntegrationRestoredProps) {
  return (
    <Layout
      preview={`${providerName} connection restored.`}
      unsubscribeUrl={unsubscribeUrl}
      category="integration issues"
    >
      <StatusIndicator status="success" label="Connection restored" />
      <Text style={text.h1}>{providerName} is back online</Text>
      <Text style={text.body}>
        Your {providerName} connection has been restored. All rules depending on{' '}
        {providerName} are active again.
      </Text>

      <DataCard>
        <InfoRow label="Integration" value={providerName} />
        <Divider />
        <InfoRow label="Status" value="Connected" />
        <Divider />
        <InfoRow label="Restored at" value={restoredAt} />
      </DataCard>

      <CtaButton href={`${appUrl}/integrations`}>
        View integrations
      </CtaButton>
    </Layout>
  );
}

IntegrationRestored.PreviewProps = {
  providerName: 'GitHub',
  restoredAt: 'Apr 30, 2026 at 5:30 PM PST',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies IntegrationRestoredProps;

export default IntegrationRestored;
