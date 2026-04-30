import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface ApprovalRequestProps {
  requesterName: string;
  ruleName: string;
  repoName: string;
  triggerEvent: string;
  requestedAt: string;
  notes?: string;
  expiryHours: number;
  approvalId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function ApprovalRequest({
  requesterName,
  ruleName,
  repoName,
  triggerEvent,
  requestedAt,
  notes,
  expiryHours,
  approvalId,
  appUrl,
  unsubscribeUrl,
}: ApprovalRequestProps) {
  return (
    <Layout
      preview={`Action required. Deployment approval for ${repoName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="approvals"
    >
      <StatusIndicator status="warning" label="Pending approval" />
      <Text style={text.h1}>Approval requested</Text>
      <Text style={text.body}>
        {requesterName} is requesting your approval to proceed with the
        following:
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <Divider />
        <InfoRow label="Repository" value={repoName} />
        <Divider />
        <InfoRow label="Triggered by" value={triggerEvent} />
        <Divider />
        <InfoRow label="Requested" value={requestedAt} />
      </DataCard>

      {notes && (
        <AlertBox severity="info" title="Context">
          {notes}
        </AlertBox>
      )}

      <CtaButton href={`${appUrl}/approvals/${approvalId}`}>
        Review and respond
      </CtaButton>

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
        This request will expire in {expiryHours} hours.
      </Text>
    </Layout>
  );
}

ApprovalRequest.PreviewProps = {
  requesterName: 'Sarah Chen',
  ruleName: 'Auto-scale staging on PR merge',
  repoName: 'tinyops/api-gateway',
  triggerEvent: 'Pull request merged',
  requestedAt: 'Apr 30, 2026 at 2:15 PM PST',
  notes: 'Scaling staging to 3 replicas after the auth service merge. Need approval before it takes effect.',
  expiryHours: 72,
  approvalId: 'appr_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ApprovalRequestProps;

export default ApprovalRequest;
