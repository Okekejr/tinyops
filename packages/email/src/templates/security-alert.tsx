import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface SecurityAlertProps {
  orgName: string;
  eventSummary: string;
  eventCount: number;
  timeWindow: string;
  ip?: string | null;
  auditLogUrl: string;
  sessionsUrl: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function SecurityAlert({
  orgName,
  eventSummary,
  eventCount,
  timeWindow,
  ip,
  auditLogUrl,
  sessionsUrl,
  appUrl,
  unsubscribeUrl,
}: SecurityAlertProps) {
  return (
    <Layout
      preview={`Security alert: ${eventSummary} on ${orgName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="security alerts"
    >
      <StatusIndicator status="warning" label="Security alert" />
      <Text style={text.h1}>Security alert on {orgName}</Text>

      <AlertBox severity="warning" title="Suspicious activity detected">
        {eventCount} {eventSummary} detected {timeWindow}.
        {ip && ` Source: ${ip}.`}
      </AlertBox>

      <CtaButton href={auditLogUrl}>View in Audit Log</CtaButton>

      <Text style={{ ...text.body, marginTop: '12px' }}>
        <a href={sessionsUrl} style={{ color: '#6366f1', textDecoration: 'underline' }}>
          Review Active Sessions
        </a>
      </Text>

      <Text style={{ ...text.caption, marginTop: '24px', color: '#6b7280' }}>
        You&apos;re receiving this because you&apos;re an owner/admin of {orgName}.
        Manage alert preferences in Settings → Security.
      </Text>
    </Layout>
  );
}

SecurityAlert.PreviewProps = {
  orgName: 'Acme Corp',
  eventSummary: 'failed authentication attempts',
  eventCount: 5,
  timeWindow: 'in the last hour',
  ip: '203.0.113.42',
  auditLogUrl: 'https://tinyops.cc/audit-log?resourceType=auth',
  sessionsUrl: 'https://tinyops.cc/settings?tab=security',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies SecurityAlertProps;

export default SecurityAlert;
