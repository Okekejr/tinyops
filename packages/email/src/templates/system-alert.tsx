import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface SystemAlertProps {
  title: string;
  body: string;
  appUrl: string;
  actionUrl?: string;
  severity?: 'danger' | 'warning' | 'success';
  alertType?: string;
  unsubscribeUrl?: string | null;
  isResend?: boolean;
}

function getCtaDetails(appUrl: string, actionUrl?: string, alertType?: string) {
  if (actionUrl) {
    const labelMap: Record<string, string> = {
      'pr-health-rollback-failed': 'View PR Health',
      'pr-health-recovery-exhausted': 'View PR Health',
      'webhook-rate-limiter-degraded': 'View Webhook Settings',
      'notification-suppression': 'View Notification Settings',
      'policy-enforcement-degraded': 'View Policies',
    };
    return { href: actionUrl, label: labelMap[alertType ?? ''] ?? 'View Dashboard' };
  }
  const isWebhookAlert = alertType?.includes('webhook');
  const isPolicyAlert = alertType?.includes('policy');
  if (isWebhookAlert) return { href: `${appUrl}/settings?tab=webhooks`, label: 'View Webhook Settings' };
  if (isPolicyAlert) return { href: `${appUrl}/policies?filter=attention`, label: 'View Policies' };
  return { href: `${appUrl}/dashboard/pr-health`, label: 'View PR Health' };
}

export function SystemAlert({
  title,
  body,
  appUrl,
  actionUrl,
  severity = 'danger',
  alertType,
  unsubscribeUrl,
  isResend,
}: SystemAlertProps) {
  const { href: ctaHref, label: ctaLabel } = getCtaDetails(appUrl, actionUrl, alertType);
  const isRecovery = severity === 'success';
  const alertBoxSeverity = isRecovery ? 'info' as const : severity === 'warning' ? 'warning' as const : 'danger' as const;
  const alertTitle = severity === 'warning' ? 'System update' : isRecovery ? 'Resolved' : 'Action required';

  return (
    <Layout
      preview={title}
      unsubscribeUrl={unsubscribeUrl}
      category="system alerts"
      isResend={isResend}
    >
      <StatusIndicator status={isRecovery ? 'success' : severity} label="System alert" />
      <Text style={text.h1}>{title}</Text>

      <AlertBox severity={alertBoxSeverity} title={alertTitle}>
        {body}
      </AlertBox>

      <CtaButton href={ctaHref}>{ctaLabel}</CtaButton>

      <Text style={{ fontSize: '12px', color: '#6b7280', marginTop: '16px' }}>
        If the link above doesn't work, log in at{' '}
        <Link href={appUrl} style={{ color: '#6b7280' }}>{appUrl}</Link>
        {' '}and navigate to Settings.
      </Text>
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
