import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { MetricRow } from '../components/metric-row';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { ProgressBar } from '../components/progress-bar';
import { text, colors } from '../components/styles';

export interface CostGuardAlertProps {
  severity: 'warning' | 'danger';
  budgetName: string;
  currentSpend: string;
  budgetLimit: string;
  percentage: number;
  topServices: string[];
  appUrl: string;
  unsubscribeUrl?: string | null;
  isResend?: boolean;
}

export function CostGuardAlert({
  severity,
  budgetName,
  currentSpend,
  budgetLimit,
  percentage,
  topServices,
  appUrl,
  unsubscribeUrl,
  isResend,
}: CostGuardAlertProps) {
  return (
    <Layout
      preview={`${budgetName} at ${percentage}% of budget.`}
      unsubscribeUrl={unsubscribeUrl}
      category="Cost Guard alerts"
      isResend={isResend}
    >
      <StatusIndicator
        status={severity}
        label={percentage >= 100 ? 'Budget exceeded' : 'Budget warning'}
      />
      <Text style={text.h1}>Budget threshold exceeded</Text>

      <MetricRow
        metrics={[
          { value: currentSpend, label: 'Current spend', color: severity === 'danger' ? colors.danger : colors.warning },
          { value: budgetLimit, label: 'Budget limit' },
          { value: `${percentage}%`, label: 'Used', color: severity === 'danger' ? colors.danger : colors.warning },
        ]}
      />

      <ProgressBar
        percentage={percentage}
        label="Budget consumption"
        detail={`${currentSpend} of ${budgetLimit}`}
      />

      <DataCard>
        <InfoRow label="Budget" value={budgetName} />
        <InfoRow label="Period" value="Month to date" last={topServices.length === 0} />
        {topServices.length > 0 && (
          <InfoRow label="Top services" value={topServices.join(', ')} last />
        )}
      </DataCard>

      <CtaButton href={`${appUrl}/dashboard/cost-guard`}>
        View spending breakdown
      </CtaButton>
    </Layout>
  );
}

CostGuardAlert.PreviewProps = {
  severity: 'warning',
  budgetName: 'Vercel Production',
  currentSpend: '$42.50',
  budgetLimit: '$50.00',
  percentage: 85,
  topServices: ['Vercel Functions', 'Edge Middleware'],
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies CostGuardAlertProps;

export default CostGuardAlert;
