import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { AlertBox } from '../components/alert-box';
import { text } from '../components/styles';

export interface TransferCompleteOldOwnerProps {
  orgName: string;
  newOwnerName: string;
  undoUrl: string;
  unsubscribeUrl?: string | null;
}

export function TransferCompleteOldOwner({
  orgName,
  newOwnerName,
  undoUrl,
  unsubscribeUrl,
}: TransferCompleteOldOwnerProps) {
  return (
    <Layout
      preview={`Ownership of ${orgName} has been transferred to ${newOwnerName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="ownership_transfer"
    >
      <StatusIndicator status="warning" label="Ownership transferred" />

      <Text style={text.h1}>Ownership transferred</Text>
      <Text style={text.body}>
        You transferred ownership of <strong>{orgName}</strong> to{' '}
        <strong>{newOwnerName}</strong>. You are now an admin.
      </Text>

      <DataCard>
        <InfoRow label="Organization" value={orgName} />
        <InfoRow label="New owner" value={newOwnerName} />
        <InfoRow label="Your new role" value="Admin" last />
      </DataCard>

      <AlertBox severity="warning" title="Want to undo?">
        You can reverse this transfer within 24 hours. After
        that, only the new owner can transfer back.
      </AlertBox>

      <CtaButton href={undoUrl}>Undo Transfer</CtaButton>

      <Text style={text.bodySmall}>
        If this wasn&apos;t you, contact us immediately at hello@tinyops.cc
      </Text>
    </Layout>
  );
}

TransferCompleteOldOwner.PreviewProps = {
  orgName: 'Acme Corp',
  newOwnerName: 'Sarah Chen',
  undoUrl: 'https://tinyops.cc/transfer-undo?token=abc123def456',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies TransferCompleteOldOwnerProps;

export default TransferCompleteOldOwner;
