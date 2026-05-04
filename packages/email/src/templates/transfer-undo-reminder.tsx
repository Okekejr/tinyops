import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface TransferUndoReminderProps {
  orgName: string;
  newOwnerName: string;
  undoUrl: string;
  unsubscribeUrl?: string | null;
}

export function TransferUndoReminder({
  orgName,
  newOwnerName,
  undoUrl,
  unsubscribeUrl,
}: TransferUndoReminderProps) {
  return (
    <Layout
      preview={`Your undo window for ${orgName} expires in 2 hours`}
      unsubscribeUrl={unsubscribeUrl}
      category="ownership_transfer"
    >
      <StatusIndicator status="warning" label="Undo window closing" />

      <Text style={text.h1}>Your undo window expires soon</Text>
      <Text style={text.body}>
        You transferred ownership of <strong>{orgName}</strong> to{' '}
        <strong>{newOwnerName}</strong>. Your undo window expires in
        approximately 2 hours.
      </Text>

      <CtaButton href={undoUrl}>Undo Transfer</CtaButton>

      <Text style={text.bodySmall}>
        After expiry, the transfer is permanent. {newOwnerName} can transfer
        back to you at any time.
      </Text>
    </Layout>
  );
}

TransferUndoReminder.PreviewProps = {
  orgName: 'Acme Corp',
  newOwnerName: 'Sarah Chen',
  undoUrl: 'https://tinyops.cc/transfer-undo?token=abc123def456',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies TransferUndoReminderProps;

export default TransferUndoReminder;
