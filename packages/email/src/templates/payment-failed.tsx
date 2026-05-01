import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { ProgressBar } from '../components/progress-bar';
import { text, colors } from '../components/styles';

export interface PaymentFailedProps {
  severity: 'first' | 'retry' | 'final';
  firstName: string;
  planName: string;
  amount: string;
  retryDate?: string;
  finalDate?: string;
  attemptNumber?: number;
  memberCount?: number;
  ruleCount?: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function PaymentFailed({
  severity,
  firstName,
  planName,
  amount,
  retryDate,
  finalDate,
  attemptNumber = 1,
  memberCount,
  ruleCount,
  appUrl,
  unsubscribeUrl,
}: PaymentFailedProps) {
  const billingUrl = `${appUrl}/settings?tab=billing`;

  return (
    <Layout
      preview={
        severity === 'first'
          ? "Your payment didn't go through. We'll try again."
          : severity === 'retry'
            ? `Attempt ${attemptNumber} of 4 failed. Update your card.`
            : 'All payment attempts failed. Update now to avoid losing access.'
      }
      unsubscribeUrl={unsubscribeUrl}
      category="billing"
    >
      {severity === 'retry' && (
        <StatusIndicator status="warning" label="Payment overdue" />
      )}
      {severity === 'final' && (
        <StatusIndicator status="danger" label="Access at risk" />
      )}

      <Text style={text.h1}>
        {severity === 'first' && "Payment didn't go through"}
        {severity === 'retry' && 'Payment retry failed'}
        {severity === 'final' && 'All payment attempts failed'}
      </Text>

      {severity === 'first' && (
        <Text style={text.body}>
          Hey {firstName}, your latest payment for TinyOps couldn&apos;t be
          processed. This happens sometimes. We&apos;ll retry automatically in a
          few days.
        </Text>
      )}

      {severity === 'retry' && (
        <AlertBox severity="warning" title="Attention needed">
          Attempt {attemptNumber} of 4 has failed. Your team&apos;s access will
          be restricted after the final attempt on {finalDate}.
        </AlertBox>
      )}

      {severity === 'final' && (
        <AlertBox severity="danger" title="Immediate action required">
          Your team&apos;s TinyOps access will be restricted within 24 hours.
          All automated rules, monitoring, and deployments will be paused.
        </AlertBox>
      )}

      <DataCard>
        <InfoRow label="Plan" value={planName} />
        <InfoRow label={severity === 'first' ? 'Amount' : 'Amount due'} value={`${amount}/mo`} />
        {severity === 'first' && retryDate && (
          <InfoRow label="Next retry" value={retryDate} />
        )}
        {severity === 'first' && (
          <InfoRow label="Attempt" value={`${attemptNumber} of 4`} last />
        )}
        {severity === 'retry' && finalDate && (
          <InfoRow label="Final attempt" value={finalDate} last />
        )}
        {severity === 'final' && memberCount != null && (
          <InfoRow label="Team affected" value={`${memberCount} members`} last={ruleCount == null} />
        )}
        {severity === 'final' && ruleCount != null && (
          <InfoRow label="Rules paused" value={`${ruleCount} active rules`} last />
        )}
      </DataCard>

      {(severity === 'first' || severity === 'retry') && (
        <ProgressBar
          percentage={(attemptNumber / 4) * 100}
          label="Payment attempts"
          detail={`Attempt ${attemptNumber} of 4`}
          color={severity === 'retry' ? colors.warning : colors.textTertiary}
        />
      )}

      {severity === 'first' && (
        <Text style={text.body}>
          If your card details have changed, you can update them now to avoid any
          interruption.
        </Text>
      )}

      <CtaButton href={billingUrl}>
        {severity === 'final'
          ? 'Update payment method now'
          : 'Update payment method'}
      </CtaButton>

      {severity === 'first' && (
        <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
          Your access is unaffected. No action needed if your bank resolves this
          automatically.
        </Text>
      )}

      {severity === 'retry' && (
        <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
          Need help? Reply to this email.
        </Text>
      )}

      {severity === 'final' && (
        <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
          <Link
            href="mailto:support@tinyops.cc?subject=Payment%20Issue%20-%20TinyOps&body=Hi%20TinyOps%20team%2C%0A%0AI%20need%20help%20with%20my%20payment%3A%0A%0A"
            style={{ color: colors.accentText, textDecoration: 'underline' }}
          >
            Contact support
          </Link>
        </Text>
      )}
    </Layout>
  );
}

PaymentFailed.PreviewProps = {
  severity: 'retry',
  firstName: 'Emmanuel',
  planName: 'Pro',
  amount: '$19',
  retryDate: 'May 3, 2026',
  finalDate: 'May 12, 2026',
  attemptNumber: 2,
  memberCount: 5,
  ruleCount: 12,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies PaymentFailedProps;

export default PaymentFailed;
