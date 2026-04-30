import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text, colors } from '../components/styles';

export interface PlanChangeProps {
  direction: 'upgrade' | 'downgrade';
  firstName: string;
  oldPlan: string;
  newPlan: string;
  effectiveDate: string;
  newAmount: string;
  featuresChanged: string[];
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function PlanChange({
  direction,
  firstName,
  oldPlan,
  newPlan,
  effectiveDate,
  newAmount,
  featuresChanged,
  appUrl,
  unsubscribeUrl,
}: PlanChangeProps) {
  const isUpgrade = direction === 'upgrade';

  return (
    <Layout
      preview={`${oldPlan} → ${newPlan}. Here's what changed.`}
      unsubscribeUrl={unsubscribeUrl}
      category="billing"
    >
      <StatusIndicator
        status={isUpgrade ? 'success' : 'neutral'}
        label={isUpgrade ? 'Plan upgraded' : 'Plan changed'}
      />

      <Text style={text.h1}>
        {isUpgrade ? 'Plan upgraded' : 'Plan changed'}
      </Text>
      <Text style={text.body}>
        Hey {firstName}, your TinyOps plan has been{' '}
        {isUpgrade ? 'upgraded' : 'changed'}.
      </Text>

      <DataCard>
        <InfoRow label="Previous plan" value={oldPlan} />
        <Divider />
        <InfoRow label="New plan" value={newPlan} />
        <Divider />
        <InfoRow label="Effective date" value={effectiveDate} />
        <Divider />
        <InfoRow label="New billing" value={`${newAmount}/mo`} />
      </DataCard>

      {!isUpgrade && featuresChanged.length > 0 && (
        <AlertBox severity="warning" title="What changed">
          {featuresChanged.join('. ') + '.'}
        </AlertBox>
      )}

      {isUpgrade && featuresChanged.length > 0 && (
        <>
          <Text style={{ ...text.bodySmall, margin: '0 0 8px 0' }}>
            What you gained:
          </Text>
          {featuresChanged.map((feature, i) => (
            <Text
              key={i}
              style={{ ...text.body, margin: '0 0 4px 0' }}
            >
              <span style={{ color: colors.success }}>+</span> {feature}
            </Text>
          ))}
        </>
      )}

      <CtaButton href={`${appUrl}/settings?tab=billing`}>
        View your plan details
      </CtaButton>
    </Layout>
  );
}

PlanChange.PreviewProps = {
  direction: 'upgrade',
  firstName: 'Emmanuel',
  oldPlan: 'Free',
  newPlan: 'Pro',
  effectiveDate: 'April 30, 2026',
  newAmount: '$19',
  featuresChanged: [
    'Unlimited rules',
    '5,000 daily executions',
    'Priority support',
    'All protection packs',
  ],
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies PlanChangeProps;

export default PlanChange;
