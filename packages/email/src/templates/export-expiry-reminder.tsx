import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ExportExpiryReminderProps {
  orgName: string;
  expiresAt: string;
  downloadUrl: string;
  unsubscribeUrl?: string | null;
}

export function ExportExpiryReminder({
  orgName,
  expiresAt,
  downloadUrl,
  unsubscribeUrl,
}: ExportExpiryReminderProps) {
  return (
    <Layout
      preview={`Your data export for ${orgName} expires in 2 days`}
      unsubscribeUrl={unsubscribeUrl}
      category="team_updates"
    >
      <StatusIndicator status="warning" label="Expiring soon" />

      <Text style={text.h1}>Your export expires soon</Text>
      <Text style={text.body}>
        Your data export for <strong>{orgName}</strong> will expire on{' '}
        <strong>{expiresAt}</strong>. Download it before it&apos;s deleted.
      </Text>

      <CtaButton href={downloadUrl}>Download Export</CtaButton>

      <Text style={text.bodySmall}>
        After expiry, you can request a new export from Settings.
      </Text>
    </Layout>
  );
}

ExportExpiryReminder.PreviewProps = {
  orgName: 'Acme Corp',
  expiresAt: 'May 11, 2026',
  downloadUrl: 'https://tinyops.cc/settings?tab=danger&export=abc123',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ExportExpiryReminderProps;

export default ExportExpiryReminder;
