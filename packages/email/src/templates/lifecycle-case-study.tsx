import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface LifecycleCaseStudyProps {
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
  appUrl: string;
  emailOrdinal: number;
  sequenceTotal: number;
  sequenceSubtitle: string;
  unsubscribeUrl?: string | null;
}

export function LifecycleCaseStudy({
  firstName,
  variant,
  appUrl,
  emailOrdinal,
  sequenceTotal,
  sequenceSubtitle,
  unsubscribeUrl,
}: LifecycleCaseStudyProps) {
  const isTips = variant === 'tips';

  return (
    <Layout
      preview={isTips
        ? 'Three tips to get more from your workspace.'
        : 'How a 6-person team cut their review cycle from 3 days to 4 hours.'}
      unsubscribeUrl={unsubscribeUrl}
      category="Getting started sequence"
    >
      {isTips ? (
        <>
          <Text style={text.h1}>Getting more from your workspace</Text>
          <Text style={text.body}>
            Hey {firstName}, here are three things power users configure in their first week:
          </Text>
          <Text style={text.body}>
            {'•'} Business hours. Rules only fire during your team&#39;s working hours, reducing noise on weekends.{'\n'}
            {'•'} Quiet hours. Notifications pause overnight so your inbox stays clean.{'\n'}
            {'•'} Custom thresholds. Set PR size limits that match your team&#39;s actual workflow.
          </Text>

          <CtaButton href={`${appUrl}/settings`}>Open settings</CtaButton>
        </>
      ) : (
        <>
          <Text style={text.h1}>Ship 40% faster with Pro</Text>
          <Text style={text.body}>
            Hey {firstName}, here is how a 6-person engineering team used TinyOps to cut their review cycle
            from 3 days to 4 hours.
          </Text>

          <DataCard>
            <Text style={{ ...text.body, fontStyle: 'italic', margin: 0 }}>
              &quot;We went from PRs sitting for days to same-day merges. The stale PR alerts alone
              saved us 10+ hours a week.&quot;
            </Text>
            <Text style={{ ...text.caption, margin: '8px 0 0 0' }}>
              Engineering Lead, Series A startup (6 engineers)
            </Text>
          </DataCard>

          <Text style={text.body}>What Pro unlocks:</Text>
          <Text style={text.body}>
            {'•'} Cost Guard. Catches cloud spend spikes before they ship.{'\n'}
            {'•'} Deploy Safety. Blocks risky deploys during freeze windows.{'\n'}
            {'•'} Unlimited rules. No cap on how many checks you run.{'\n'}
            {'•'} 1,000 executions/day. 10x the free tier limit.
          </Text>

          <CtaButton href={`${appUrl}/settings?tab=billing`}>See Pro plan details</CtaButton>

          <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
            No pressure. Your free plan keeps working.
          </Text>
        </>
      )}

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Questions? Reply to this email.
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '8px 0 0 0' }}>
        Email {emailOrdinal} of {sequenceTotal} {'·'} {sequenceSubtitle}
      </Text>
    </Layout>
  );
}

LifecycleCaseStudy.PreviewProps = {
  firstName: 'Emmanuel',
  variant: 'standard',
  state: {
    hasIntegration: true,
    integrationCount: 2,
    activeRuleCount: 5,
    executionCount: 34,
    issuesFoundCount: 12,
    topIssues: [],
    usagePercent: 34,
    memberCount: 3,
  },
  appUrl: 'https://tinyops.cc',
  emailOrdinal: 4,
  sequenceTotal: 5,
  sequenceSubtitle: 'Your workspace journey',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123?c=onboarding',
} satisfies LifecycleCaseStudyProps;

export default LifecycleCaseStudy;
