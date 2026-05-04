import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ApprovalReminderProps {
  ruleName: string;
  requestedAt: string;
  hoursRemaining: number;
  approvalId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function ApprovalReminder({
  ruleName,
  requestedAt,
  hoursRemaining,
  approvalId,
  appUrl,
  unsubscribeUrl,
}: ApprovalReminderProps) {
  return (
    <Layout
      preview={`Expiring soon: "${ruleName}" needs your review`}
      unsubscribeUrl={unsubscribeUrl}
      category="approvals"
    >
      <StatusIndicator status="warning" label="Expiring soon" />
      <Text style={text.h1}>Approval expiring in {hoursRemaining}h</Text>
      <Text style={text.body}>
        An approval request for <strong>{ruleName}</strong> will expire in{' '}
        {hoursRemaining} hours if no reviewer responds.
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <InfoRow label="Requested" value={requestedAt} />
        <InfoRow label="Expires in" value={`${hoursRemaining} hours`} last />
      </DataCard>

      <CtaButton href={`${appUrl}/approvals`}>
        Review now
      </CtaButton>
    </Layout>
  );
}

ApprovalReminder.PreviewProps = {
  ruleName: 'Auto-scale staging on PR merge',
  requestedAt: 'May 1, 2026 at 2:15 PM',
  hoursRemaining: 11,
  approvalId: 'appr_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ApprovalReminderProps;

export default ApprovalReminder;
