import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text, colors } from '../components/styles';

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
        <Divider />
        <InfoRow label="Plan" value={planName} />
        <Divider />
        <InfoRow label="Team" value={`${memberCount} member${memberCount !== 1 ? 's' : ''}`} />
      </DataCard>

      <Text style={text.body}>Here&apos;s what to do first:</Text>
      <Text style={{ ...text.body, margin: '0 0 8px 0' }}>
        <span style={{ color: colors.accent, fontWeight: 600 }}>1.</span>{' '}
        Connect your GitHub repositories
      </Text>
      <Text style={{ ...text.body, margin: '0 0 8px 0' }}>
        <span style={{ color: colors.accent, fontWeight: 600 }}>2.</span>{' '}
        Configure your first rule
      </Text>
      <Text style={{ ...text.body, margin: '0 0 24px 0' }}>
        <span style={{ color: colors.accent, fontWeight: 600 }}>3.</span>{' '}
        Invite your team
      </Text>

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
