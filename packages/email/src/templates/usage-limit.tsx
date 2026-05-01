import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { MetricRow } from '../components/metric-row';
import { CtaButton } from '../components/cta-button';
import { ProgressBar } from '../components/progress-bar';
import { text, colors } from '../components/styles';

export interface UsageLimitProps {
  firstName: string;
  planName: string;
  used: number;
  limit: number;
  percentage: number;
  nextPlan: string;
  nextLimit: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function UsageLimit({
  firstName,
  planName,
  used,
  limit,
  percentage,
  nextPlan,
  nextLimit,
  appUrl,
  unsubscribeUrl,
}: UsageLimitProps) {
  return (
    <Layout
      preview="Upgrade to keep your automation running."
      unsubscribeUrl={unsubscribeUrl}
      category="billing"
    >
      <StatusIndicator status="warning" label="Usage warning" />
      <Text style={text.h1}>Approaching your plan limit</Text>

      <MetricRow
        metrics={[
          { value: String(used), label: 'Used today' },
          { value: String(limit), label: 'Daily limit' },
          { value: `${percentage}%`, label: 'Consumed', color: percentage >= 90 ? colors.danger : colors.warning },
        ]}
      />

      <ProgressBar
        percentage={percentage}
        label="Daily execution usage"
        detail={`${used.toLocaleString()} of ${limit.toLocaleString()} executions`}
      />

      <Text style={text.body}>
        Hey {firstName}, your team has used {used} of {limit} daily executions.
        Upgrade to {nextPlan} for {nextLimit}.
      </Text>

      <CtaButton href={`${appUrl}/settings?tab=billing`}>
        Upgrade plan
      </CtaButton>

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
        Current plan: {planName}
      </Text>
    </Layout>
  );
}

UsageLimit.PreviewProps = {
  firstName: 'Emmanuel',
  planName: 'Free',
  used: 82,
  limit: 100,
  percentage: 82,
  nextPlan: 'Pro',
  nextLimit: '5,000/day',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies UsageLimitProps;

export default UsageLimit;
