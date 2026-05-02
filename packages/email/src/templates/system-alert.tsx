import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface SystemAlertProps {
  title: string;
  body: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function SystemAlert({
  title,
  body,
  appUrl,
  unsubscribeUrl,
}: SystemAlertProps) {
  return (
    <Layout
      preview={title}
      unsubscribeUrl={unsubscribeUrl}
      category="system alerts"
    >
      <StatusIndicator status="danger" label="System alert" />
      <Text style={text.h1}>{title}</Text>

      <AlertBox severity="danger" title="Action required">
        {body}
      </AlertBox>

      <CtaButton href={`${appUrl}/dashboard/pr-health`}>View PR Health</CtaButton>
    </Layout>
  );
}

SystemAlert.PreviewProps = {
  title: 'PR Health monitoring broken',
  body: 'PR Health monitoring is broken. Rollback to my-org/api-server failed after switch attempt to my-org/frontend.',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies SystemAlertProps;

export default SystemAlert;
