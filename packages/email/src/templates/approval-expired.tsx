import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ApprovalExpiredProps {
  ruleName: string;
  requestedAt: string;
  expiredAt: string;
  expiryHours: number;
  approvalId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function ApprovalExpired({
  ruleName,
  requestedAt,
  expiredAt,
  expiryHours,
  approvalId,
  appUrl,
  unsubscribeUrl,
}: ApprovalExpiredProps) {
  return (
    <Layout
      preview={`Expired: "${ruleName}" received no response`}
      unsubscribeUrl={unsubscribeUrl}
      category="approvals"
    >
      <StatusIndicator status="neutral" label="Expired" />
      <Text style={text.h1}>Your request expired</Text>
      <Text style={text.body}>
        Your approval request for <strong>{ruleName}</strong> did not receive a
        response within the {expiryHours}-hour window and has been automatically
        closed.
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <InfoRow label="Requested" value={requestedAt} />
        <InfoRow label="Expired" value={expiredAt} last />
      </DataCard>

      <AlertBox severity="info" title="Next steps">
        You can submit a new request from the rule page if this action is still
        needed. If time-sensitive, contact your team admin directly.
      </AlertBox>

      <CtaButton href={`${appUrl}/approvals?tab=history`}>
        View in history
      </CtaButton>
    </Layout>
  );
}

ApprovalExpired.PreviewProps = {
  ruleName: 'Auto-scale staging on PR merge',
  requestedAt: 'May 1, 2026 at 2:15 PM',
  expiredAt: 'May 4, 2026 at 2:15 PM',
  expiryHours: 72,
  approvalId: 'appr_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ApprovalExpiredProps;

export default ApprovalExpired;
