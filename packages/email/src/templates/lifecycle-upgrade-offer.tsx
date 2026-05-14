import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { ProgressBar } from '../components/progress-bar';
import { CodeBlock } from '../components/code-block';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface LifecycleUpgradeOfferProps {
  firstName: string;
  variant: string;
  state: {
    hasIntegration: boolean;
    integrationCount: number;
    activeRuleCount: number;
    executionCount: number;
    issuesFoundCount: number;
    topIssues: Array<{ title: string; repoName: string; daysOld?: number }>;
    usagePercent: number;
    memberCount: number;
  };
  promoCode?: string;
  promoExpiresAt?: string;
  appUrl: string;
  emailOrdinal: number;
  sequenceTotal: number;
  sequenceSubtitle: string;
  unsubscribeUrl?: string | null;
}

export function LifecycleUpgradeOffer({
  firstName,
  variant,
  state,
  promoCode,
  promoExpiresAt,
  appUrl,
  emailOrdinal,
  sequenceTotal,
  sequenceSubtitle,
  unsubscribeUrl,
}: LifecycleUpgradeOfferProps) {
  const isActive = variant === 'active_free';

  return (
    <Layout
      preview={promoCode
        ? `Use code ${promoCode} for 20% off Pro, valid for 7 days.`
        : '20% off Pro for your first 3 months.'}
      unsubscribeUrl={unsubscribeUrl}
      category="Getting started sequence"
    >
      <StatusIndicator status="info" label="2-week check-in" />

      <Text style={text.h1}>20% off Pro for your first 3 months</Text>

      {isActive ? (
        <>
          <Text style={text.body}>
            Hey {firstName}, you have been active for two weeks. Here is your usage so far:
          </Text>

          <ProgressBar percentage={state.usagePercent} label={`${state.usagePercent}% of free tier used`} />

          <Text style={text.body}>
            You have run {state.executionCount} checks across {state.activeRuleCount} rules.
            As an early adopter, here is exclusive pricing before we raise rates:
          </Text>
        </>
      ) : (
        <>
          <Text style={text.body}>
            Hey {firstName}, your workspace is still running. Here is what you might have missed:
          </Text>
          <Text style={text.body}>
            {'•'} PR Health monitors stale PRs and oversized diffs{'\n'}
            {'•'} Cost Guard catches cloud spend spikes before deploy{'\n'}
            {'•'} Deploy Safety blocks risky releases during freeze windows
          </Text>
          <Text style={text.body}>
            As an early adopter, you qualify for exclusive pricing:
          </Text>
        </>
      )}

      {promoCode && (
        <CodeBlock>{promoCode}</CodeBlock>
      )}

      <Text style={{ ...text.body, textAlign: 'center' as const }}>
        {promoCode
          ? `20% off Pro for 3 months. ${promoExpiresAt ? `Valid until ${promoExpiresAt}.` : 'Valid for 7 days.'}`
          : '20% off Pro for your first 3 months. Early adopter pricing.'}
      </Text>

      <CtaButton href={promoCode
        ? `${appUrl}/settings?tab=billing&promo=${promoCode}`
        : `${appUrl}/settings?tab=billing`}>
        Upgrade to Pro
      </CtaButton>

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
        We will not ask again. Your free plan keeps working either way.
      </Text>

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Questions? Reply to this email.
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '8px 0 0 0' }}>
        Email {emailOrdinal} of {sequenceTotal} {'·'} {sequenceSubtitle}
      </Text>
    </Layout>
  );
}

LifecycleUpgradeOffer.PreviewProps = {
  firstName: 'Emmanuel',
  variant: 'active_free',
  state: {
    hasIntegration: true,
    integrationCount: 2,
    activeRuleCount: 4,
    executionCount: 67,
    issuesFoundCount: 18,
    topIssues: [],
    usagePercent: 48,
    memberCount: 3,
  },
  promoCode: 'TINYOPS20-ABC123',
  promoExpiresAt: 'May 21, 2026',
  appUrl: 'https://tinyops.cc',
  emailOrdinal: 5,
  sequenceTotal: 5,
  sequenceSubtitle: 'Your 2-week check-in',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123?c=onboarding',
} satisfies LifecycleUpgradeOfferProps;

export default LifecycleUpgradeOffer;
