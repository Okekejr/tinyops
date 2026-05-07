import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface SessionsRevokedProps {
  revokedCount: number;
  triggeredAt: string;
  deviceName: string;
  settingsUrl: string;
  appUrl: string;
}

export function SessionsRevoked({
  revokedCount,
  triggeredAt,
  deviceName,
  settingsUrl,
  appUrl,
}: SessionsRevokedProps) {
  return (
    <Layout
      preview={`All sessions signed out — ${revokedCount} session${revokedCount !== 1 ? 's' : ''} revoked`}
      category="security"
    >
      <StatusIndicator status="warning" label="Security action" />
      <Text style={text.h1}>All other sessions signed out</Text>

      <AlertBox severity="warning" title="Sessions revoked">
        {revokedCount} session{revokedCount !== 1 ? 's were' : ' was'} signed out
        on {triggeredAt} from {deviceName}.
      </AlertBox>

      <Text style={text.body}>
        If this was you, no further action is needed. Your current session remains active.
      </Text>

      <Text style={{ ...text.body, marginTop: '12px' }}>
        If this wasn&apos;t you, change your password immediately:
      </Text>

      <CtaButton href={settingsUrl}>Go to Security Settings</CtaButton>

      <Text style={{ ...text.caption, marginTop: '24px', color: '#6b7280' }}>
        This is a security notification from TinyOps. You cannot unsubscribe from security emails.
      </Text>
    </Layout>
  );
}

SessionsRevoked.PreviewProps = {
  revokedCount: 3,
  triggeredAt: 'May 7, 2026 at 2:30 PM UTC',
  deviceName: 'Chrome on macOS',
  settingsUrl: 'https://tinyops.cc/settings?tab=security',
  appUrl: 'https://tinyops.cc',
} satisfies SessionsRevokedProps;

export default SessionsRevoked;
