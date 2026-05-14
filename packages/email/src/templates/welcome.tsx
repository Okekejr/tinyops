import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { StatusIndicator } from '../components/status-indicator';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface WelcomeProps {
  firstName: string;
  workspaceName: string;
  planName: string;
  memberCount: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function Welcome({
  firstName,
  workspaceName,
  planName,
  memberCount,
  appUrl,
  unsubscribeUrl,
}: WelcomeProps) {
  return (
    <Layout
      preview="Your DevOps automation platform is ready."
      unsubscribeUrl={unsubscribeUrl}
      category="Getting started sequence"
    >
      <StatusIndicator status="success" label="Workspace created" />

      <Text style={text.h1}>Your workspace is ready</Text>
      <Text style={text.body}>
        Hey {firstName}, your workspace is set up. Connect GitHub to start catching stale PRs,
        oversized diffs, and risky deploys automatically.
      </Text>

      <DataCard>
        <InfoRow label="Workspace" value={workspaceName} />
        <InfoRow label="Plan" value={planName} />
        <InfoRow label="Team" value={`${memberCount} member${memberCount !== 1 ? 's' : ''}`} last />
      </DataCard>

      <CtaButton href={`${appUrl}/integrations/github`}>Connect GitHub</CtaButton>

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '12px 0 0 0' }}>
        Or <a href={`${appUrl}/dashboard`} style={{ color: '#6366f1' }}>explore the dashboard first</a>
      </Text>

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Questions? Reply to this email.
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '8px 0 0 0' }}>
        Email 1 of 5 {'·'} Getting started
      </Text>
    </Layout>
  );
}

Welcome.PreviewProps = {
  firstName: 'Emmanuel',
  workspaceName: 'TinyOps HQ',
  planName: 'Free',
  memberCount: 1,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123?c=onboarding',
} satisfies WelcomeProps;

export default Welcome;
