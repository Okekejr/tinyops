import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface AccountDeletionConfirmProps {
  confirmUrl: string;
  expiresIn: string;
  unsubscribeUrl?: string | null;
}

export function AccountDeletionConfirm({
  confirmUrl,
  expiresIn,
  unsubscribeUrl,
}: AccountDeletionConfirmProps) {
  return (
    <Layout
      preview="Confirm your TinyOps account deletion."
      unsubscribeUrl={unsubscribeUrl}
      category="account"
    >
      <StatusIndicator status="danger" label="Action required" />

      <Text style={text.h1}>Confirm account deletion</Text>

      <Text style={text.body}>
        You requested to delete your TinyOps account. Click the button below to
        confirm. This link expires in {expiresIn}.
      </Text>

      <AlertBox severity="danger" title="This action starts a 30-day deletion process">
        After 30 days, your account and all personal data will be permanently
        purged.
      </AlertBox>

      <CtaButton href={confirmUrl}>Confirm Account Deletion</CtaButton>

      <Text style={text.caption}>
        If you did not request this, ignore this email. Your account will remain
        active.
      </Text>

      <Text style={text.caption}>
        Link not working? Copy this URL: {confirmUrl}
      </Text>
    </Layout>
  );
}

AccountDeletionConfirm.PreviewProps = {
  confirmUrl: 'https://tinyops.cc/account/confirm-deletion?token=abc123def456',
  expiresIn: '24 hours',
  unsubscribeUrl: null,
} satisfies AccountDeletionConfirmProps;

export default AccountDeletionConfirm;
