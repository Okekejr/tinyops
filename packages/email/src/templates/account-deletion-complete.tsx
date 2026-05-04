import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface AccountDeletionCompleteProps {
  email: string;
  requestDate: string;
  appUrl: string;
}

export function AccountDeletionComplete({
  email,
  requestDate,
  appUrl,
}: AccountDeletionCompleteProps) {
  return (
    <Layout
      preview="Your TinyOps account has been deleted."
      category="account"
    >
      <StatusIndicator status="info" label="Account deleted" />

      <Text style={text.h1}>Account deleted</Text>

      <Text style={text.body}>
        Your TinyOps account ({email}) has been permanently deleted as requested
        on {requestDate}.
      </Text>

      <AlertBox severity="info" title="What was removed">
        Your profile, sessions, preferences, and all personal data have been
        permanently purged in accordance with GDPR and CCPA.
      </AlertBox>

      <Text style={text.body}>
        If you&apos;d like to use TinyOps again in the future, you&apos;re
        welcome to create a new account at any time.
      </Text>

      <CtaButton href={appUrl} variant="secondary">
        Visit TinyOps
      </CtaButton>
    </Layout>
  );
}

AccountDeletionComplete.PreviewProps = {
  email: 'emmanuel@acme.io',
  requestDate: 'May 4, 2026',
  appUrl: 'https://tinyops.cc',
} satisfies AccountDeletionCompleteProps;

export default AccountDeletionComplete;
