import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface BillingRecoveryCompleteProps {
  firstName: string;
  planName: string;
  restoredCount: number;
  byMode: Record<string, number>;
  failedCount: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function BillingRecoveryComplete({
  firstName,
  planName,
  restoredCount,
  byMode,
  failedCount,
  appUrl,
  unsubscribeUrl,
}: BillingRecoveryCompleteProps) {
  const billingUrl = `${appUrl}/settings?tab=billing`;
  const hasFailures = failedCount > 0;
  const breakdown = Object.entries(byMode)
    .map(([mode, count]) => `${count} → ${mode}`)
    .join(', ');

  return (
    <Layout
      preview={
        hasFailures
          ? `Your subscription is active, but ${failedCount} rules need attention.`
          : 'Welcome back! Your subscription is active and all rules are restored.'
      }
      unsubscribeUrl={unsubscribeUrl}
      category="billing"
    >
      <StatusIndicator status={hasFailures ? 'warning' : 'success'} label={hasFailures ? 'Partially restored' : 'Fully restored'} />

      <Text style={text.h1}>
        {hasFailures ? 'Your subscription is active' : 'Welcome back!'}
      </Text>

      <Text style={text.body}>
        {hasFailures
          ? `Hey ${firstName}, your ${planName} plan is active again, but ${failedCount} rule${failedCount !== 1 ? 's' : ''} could not be automatically restored.`
          : `Hey ${firstName}, your ${planName} plan is active and all your rules have been restored.`}
      </Text>

      {hasFailures && (
        <AlertBox severity="warning" title="Action needed">
          {failedCount} rule{failedCount !== 1 ? 's' : ''} could not be automatically restored.
          Please review and re-enable them manually.
        </AlertBox>
      )}

      <DataCard>
        <InfoRow label="Plan" value={planName} />
        <InfoRow label="Rules restored" value={`${restoredCount}${breakdown ? ` (${breakdown})` : ''}`} />
        {hasFailures && <InfoRow label="Needs attention" value={`${failedCount} rule${failedCount !== 1 ? 's' : ''}`} />}
        <InfoRow label="Integrations" value="All connected" />
        <InfoRow label="PR-Health monitoring" value="Active" last />
      </DataCard>

      <CtaButton href={billingUrl}>
        {hasFailures ? 'Review and re-enable' : 'Review my account'}
      </CtaButton>
    </Layout>
  );
}

BillingRecoveryComplete.PreviewProps = {
  firstName: 'Emmanuel',
  planName: 'Pro',
  restoredCount: 12,
  byMode: { live: 8, shadow: 4 },
  failedCount: 0,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies BillingRecoveryCompleteProps;

export default BillingRecoveryComplete;
