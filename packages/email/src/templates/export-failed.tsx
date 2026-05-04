import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ExportFailedProps {
  orgName: string;
  unsubscribeUrl?: string | null;
}

export function ExportFailed({
  orgName,
  unsubscribeUrl,
}: ExportFailedProps) {
  return (
    <Layout
      preview={`Your data export for ${orgName} could not be completed`}
      unsubscribeUrl={unsubscribeUrl}
      category="team_updates"
    >
      <StatusIndicator status="danger" label="Export failed" />

      <Text style={text.h1}>Export could not be completed</Text>
      <Text style={text.body}>
        We encountered an issue while generating your data export for{' '}
        <strong>{orgName}</strong>.
      </Text>
      <Text style={text.body}>
        This does not count against your daily export limit. You can try again.
      </Text>

      <CtaButton href="https://tinyops.cc/settings?tab=danger">
        Go to Settings
      </CtaButton>

      <Text style={text.bodySmall}>
        If this keeps happening, contact hello@tinyops.cc
      </Text>
    </Layout>
  );
}

ExportFailed.PreviewProps = {
  orgName: 'Acme Corp',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ExportFailedProps;

export default ExportFailed;
