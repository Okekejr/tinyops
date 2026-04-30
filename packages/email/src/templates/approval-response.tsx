import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface ApprovalResponseProps {
  status: 'approved' | 'denied';
  ruleName: string;
  responderName: string;
  respondedAt: string;
  comment?: string;
  executionStatus?: 'success' | 'failed';
  approvalId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function ApprovalResponse({
  status,
  ruleName,
  responderName,
  respondedAt,
  comment,
  executionStatus,
  approvalId,
  appUrl,
  unsubscribeUrl,
}: ApprovalResponseProps) {
  const isApproved = status === 'approved';

  return (
    <Layout
      preview={`${isApproved ? 'Approved' : 'Denied'}: ${ruleName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="approvals"
    >
      <StatusIndicator
        status={isApproved ? 'success' : 'danger'}
        label={isApproved ? 'Approved' : 'Denied'}
      />
      <Text style={text.h1}>
        Your request was {isApproved ? 'approved' : 'denied'}
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <Divider />
        <InfoRow label="Responded by" value={responderName} />
        <Divider />
        <InfoRow label="Response time" value={respondedAt} />
        {comment && (
          <>
            <Divider />
            <InfoRow label="Comment" value={comment} />
          </>
        )}
      </DataCard>

      {isApproved && executionStatus === 'success' && (
        <Text style={text.body}>The rule has been enabled.</Text>
      )}

      {isApproved && executionStatus === 'failed' && (
        <AlertBox severity="danger" title="Execution failed">
          The rule was approved but failed to execute. You can retry from the
          approvals page.
        </AlertBox>
      )}

      <CtaButton href={`${appUrl}/approvals/${approvalId}`}>
        View details
      </CtaButton>
    </Layout>
  );
}

ApprovalResponse.PreviewProps = {
  status: 'approved',
  ruleName: 'Auto-scale staging on PR merge',
  responderName: 'Sarah Chen',
  respondedAt: 'Apr 30, 2026 at 3:42 PM PST',
  comment: 'Looks good, approved for staging.',
  executionStatus: 'success',
  approvalId: 'appr_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ApprovalResponseProps;

export default ApprovalResponse;
