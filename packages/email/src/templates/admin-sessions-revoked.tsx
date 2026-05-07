import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface AdminSessionsRevokedProps {
  revokedCount: number;
  adminName: string;
  triggeredAt: string;
  settingsUrl: string;
  appUrl: string;
}

export function AdminSessionsRevoked({
  revokedCount,
  adminName,
  triggeredAt,
  settingsUrl,
  appUrl,
}: AdminSessionsRevokedProps) {
  return (
    <Layout
      preview={`An administrator signed you out of ${revokedCount} session${revokedCount !== 1 ? 's' : ''}`}
      category="security"
    >
      <StatusIndicator status="warning" label="Security action" />
      <Text style={text.h1}>Sessions signed out by administrator</Text>

      <AlertBox severity="warning" title="Admin action">
        {adminName} signed you out of {revokedCount} session{revokedCount !== 1 ? 's' : ''} on {triggeredAt}.
      </AlertBox>

      <Text style={text.body}>
        All your other devices have been signed out. You&apos;ll need to sign in again on those devices.
      </Text>

      <Text style={{ ...text.body, marginTop: '12px' }}>
        If this was unexpected, contact your organization administrator.
      </Text>

      <CtaButton href={settingsUrl}>Go to Security Settings</CtaButton>

      <Text style={{ ...text.caption, marginTop: '24px', color: '#6b7280' }}>
        This is a security notification from TinyOps. You cannot unsubscribe from security emails.
      </Text>
    </Layout>
  );
}

AdminSessionsRevoked.PreviewProps = {
  revokedCount: 2,
  adminName: 'Jane Smith',
  triggeredAt: 'May 7, 2026 at 3:15 PM UTC',
  settingsUrl: 'https://tinyops.cc/settings?tab=security',
  appUrl: 'https://tinyops.cc',
} satisfies AdminSessionsRevokedProps;

export default AdminSessionsRevoked;
