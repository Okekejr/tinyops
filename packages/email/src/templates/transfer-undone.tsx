import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { text } from '../components/styles';

export interface TransferUndoneProps {
  orgName: string;
  ownerName: string;
  unsubscribeUrl?: string | null;
}

export function TransferUndone({
  orgName,
  ownerName,
  unsubscribeUrl,
}: TransferUndoneProps) {
  return (
    <Layout
      preview={`Ownership transfer of ${orgName} has been reversed`}
      unsubscribeUrl={unsubscribeUrl}
      category="ownership_transfer"
    >
      <StatusIndicator status="neutral" label="Transfer reversed" />

      <Text style={text.h1}>Transfer reversed</Text>
      <Text style={text.body}>
        The ownership transfer of <strong>{orgName}</strong> has been reversed.{' '}
        <strong>{ownerName}</strong> is the owner again.
      </Text>

      <DataCard>
        <InfoRow label="Organization" value={orgName} />
        <InfoRow label="Owner" value={ownerName} last />
      </DataCard>

      <Text style={text.bodySmall}>
        If this was unexpected, contact hello@tinyops.cc
      </Text>
    </Layout>
  );
}

TransferUndone.PreviewProps = {
  orgName: 'Acme Corp',
  ownerName: 'Emmanuel',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies TransferUndoneProps;

export default TransferUndone;
