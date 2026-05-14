import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface LifecycleActivationProps {
  firstName: string;
  variant: string;
  appUrl: string;
  emailOrdinal: number;
  sequenceTotal: number;
  sequenceSubtitle: string;
  unsubscribeUrl?: string | null;
}

export function LifecycleActivation({
  firstName,
  variant,
  appUrl,
  emailOrdinal,
  sequenceTotal,
  sequenceSubtitle,
  unsubscribeUrl,
}: LifecycleActivationProps) {
  const hasIntegration = variant === 'has_integration';

  return (
    <Layout
      preview="See stale PRs, oversized diffs, and missing tests flagged automatically."
      unsubscribeUrl={unsubscribeUrl}
      category="Getting started sequence"
    >
      <Text style={text.h1}>Activate PR Health in one click</Text>
      <Text style={text.body}>
        Hey {firstName}, PR Health monitors your repositories and catches issues before they ship.
      </Text>

      <Text style={text.body}>
        {hasIntegration
          ? 'Your GitHub connection is ready. Activate PR Health to start scanning your pull requests.'
          : 'Connect GitHub to get started. We scan your open PRs and flag potential issues automatically.'}
      </Text>

      <Text style={text.body}>What it catches:</Text>
      <Text style={text.body}>
        {'•'} Stale PRs that have been open too long{'\n'}
        {'•'} Oversized diffs that slow down reviews{'\n'}
        {'•'} Missing test coverage in changed files
      </Text>

      <CtaButton href={hasIntegration ? `${appUrl}/dashboard` : `${appUrl}/integrations/github`}>
        {hasIntegration ? 'Activate PR Health' : 'Connect GitHub'}
      </CtaButton>

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
        Read-only access. We never see your code, only PR metadata. Disconnect anytime in Settings.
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

LifecycleActivation.PreviewProps = {
  firstName: 'Emmanuel',
  variant: 'no_integration',
  appUrl: 'https://tinyops.cc',
  emailOrdinal: 2,
  sequenceTotal: 5,
  sequenceSubtitle: 'Getting started',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123?c=onboarding',
} satisfies LifecycleActivationProps;

export default LifecycleActivation;
