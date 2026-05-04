import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text, colors } from '../components/styles';

export interface TransferCompleteNewOwnerProps {
  orgName: string;
  oldOwnerName: string;
  settingsUrl: string;
  unsubscribeUrl?: string | null;
}

export function TransferCompleteNewOwner({
  orgName,
  oldOwnerName,
  settingsUrl,
  unsubscribeUrl,
}: TransferCompleteNewOwnerProps) {
  return (
    <Layout
      preview={`You are now the owner of ${orgName} on TinyOps`}
      unsubscribeUrl={unsubscribeUrl}
      category="ownership_transfer"
    >
      <StatusIndicator status="success" label="You are the new owner" />

      <Text style={text.h1}>You are now the owner of {orgName}</Text>
      <Text style={text.body}>
        <strong>{oldOwnerName}</strong> has transferred ownership of{' '}
        <strong>{orgName}</strong> to you. You now have full control of the
        organization.
      </Text>

      <DataCard>
        <Text style={{ ...text.h3, margin: '0 0 12px 0' }}>As the owner, you can:</Text>
        {['Manage billing and subscriptions', 'Add and remove team members', 'Configure integrations', 'Transfer or delete the organization'].map((item, i) => (
          <Text key={i} style={{ ...text.bodySmall, margin: '0 0 6px 0' }}>
            <span style={{ color: colors.success, fontSize: '10px' }}>✓</span>
            {'  '}{item}
          </Text>
        ))}
      </DataCard>

      <Text style={{ ...text.body, fontWeight: 600 }}>
        You are now responsible for this organization&apos;s billing.
      </Text>

      <CtaButton href={settingsUrl}>Go to Settings</CtaButton>

      <Text style={text.bodySmall}>
        Questions? Contact hello@tinyops.cc
      </Text>
    </Layout>
  );
}

TransferCompleteNewOwner.PreviewProps = {
  orgName: 'Acme Corp',
  oldOwnerName: 'Emmanuel',
  settingsUrl: 'https://tinyops.cc/settings?tab=danger',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies TransferCompleteNewOwnerProps;

export default TransferCompleteNewOwner;
