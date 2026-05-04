import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OrgDeletionCancelledProps {
  orgName: string;
  ownerName: string;
  dashboardUrl: string;
  unsubscribeUrl?: string | null;
}

export function OrgDeletionCancelled({
  orgName,
  ownerName,
  dashboardUrl,
  unsubscribeUrl,
}: OrgDeletionCancelledProps) {
  return (
    <Layout
      preview={`"${orgName}" deletion has been cancelled.`}
      unsubscribeUrl={unsubscribeUrl}
      category="organization"
    >
      <StatusIndicator status="success" label="Deletion cancelled" />

      <Text style={text.h1}>Deletion cancelled</Text>

      <Text style={text.body}>
        Good news. The scheduled deletion of &ldquo;{orgName}&rdquo; has been
        cancelled by {ownerName}. Your access is unaffected.
      </Text>

      <AlertBox severity="info" title="No action needed">
        Everything is back to normal. Your data and access remain intact.
      </AlertBox>

      <CtaButton href={dashboardUrl}>Open Dashboard</CtaButton>
    </Layout>
  );
}

OrgDeletionCancelled.PreviewProps = {
  orgName: 'Acme Corp',
  ownerName: 'Emmanuel',
  dashboardUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies OrgDeletionCancelledProps;

export default OrgDeletionCancelled;
