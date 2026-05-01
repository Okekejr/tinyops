import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { StepList } from '../components/step-list';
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
      category="welcome"
    >
      <Text style={text.h1}>Welcome to TinyOps</Text>
      <Text style={text.body}>
        Hey {firstName}, your workspace is ready. TinyOps helps your team ship
        faster with automated PR reviews, cost monitoring, and deployment
        safeguards.
      </Text>

      <DataCard>
        <InfoRow label="Workspace" value={workspaceName} />
        <InfoRow label="Plan" value={planName} />
        <InfoRow label="Team" value={`${memberCount} member${memberCount !== 1 ? 's' : ''}`} last />
      </DataCard>

      <Text style={text.body}>Here&apos;s what to do first:</Text>
      <StepList steps={[
        'Connect your GitHub repositories',
        'Configure your first rule',
        'Invite your team',
      ]} />

      <CtaButton href={`${appUrl}/dashboard`}>Open your dashboard</CtaButton>

      <Text style={{ ...text.bodySmall, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Questions? Reply to this email or check our docs.
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '8px 0 0 0' }}>
        You can customize your notification preferences anytime in Settings.
      </Text>
    </Layout>
  );
}

Welcome.PreviewProps = {
  firstName: 'Emmanuel',
  workspaceName: 'TinyOps HQ',
  planName: 'Pro',
  memberCount: 3,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies WelcomeProps;

export default Welcome;
