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
  severity?: 'danger' | 'warning' | 'success';
  alertType?: string;
  unsubscribeUrl?: string | null;
}

export function SystemAlert({
  title,
  body,
  appUrl,
  severity = 'danger',
  alertType,
  unsubscribeUrl,
}: SystemAlertProps) {
  const isWebhookAlert = alertType?.includes('webhook');
  const ctaHref = isWebhookAlert ? `${appUrl}/settings#webhooks` : `${appUrl}/dashboard/pr-health`;
  const ctaLabel = isWebhookAlert ? 'View Webhook Settings' : 'View PR Health';
  const isRecovery = severity === 'success';
  const alertBoxSeverity = isRecovery ? 'info' as const : severity === 'warning' ? 'warning' as const : 'danger' as const;
  const alertTitle = severity === 'warning' ? 'System update' : isRecovery ? 'Resolved' : 'Action required';

  return (
    <Layout
      preview={title}
      unsubscribeUrl={unsubscribeUrl}
      category="system alerts"
    >
      <StatusIndicator status={isRecovery ? 'success' : severity} label="System alert" />
      <Text style={text.h1}>{title}</Text>

      <AlertBox severity={alertBoxSeverity} title={alertTitle}>
        {body}
      </AlertBox>

      <CtaButton href={ctaHref}>{ctaLabel}</CtaButton>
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
