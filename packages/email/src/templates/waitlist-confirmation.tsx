import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { text, colors } from '../components/styles';

export interface WaitlistConfirmationProps {
  unsubscribeUrl?: string | null;
}

export function WaitlistConfirmation({ unsubscribeUrl }: WaitlistConfirmationProps) {
  return (
    <Layout
      preview="You're on the TinyOps waitlist — we'll email you when it's time."
      unsubscribeUrl={unsubscribeUrl}
      category="waitlist"
    >
      <Text style={text.body}>
        You're on the list.
      </Text>

      <Text style={text.body}>
        We're building automated guardrails for dev teams — PR health checks,
        cost monitoring, deploy safety, and policy enforcement. All config-driven,
        all GitHub-native.
      </Text>

      <Text style={text.body}>
        Here's what to expect:
      </Text>

      <Text style={text.bodySmall}>
        - Progress updates every few weeks (no spam, ever){'\n'}
        - Early access before the public launch{'\n'}
        - You can reply to this email anytime with questions
      </Text>

      <Text style={text.body}>
        We're targeting early access over the coming weeks. Follow the build journey:
      </Text>

      <CtaButton href="https://tinyops.cc/changelog">
        See what we're building
      </CtaButton>

      <Text style={{ ...text.bodySmall, marginTop: '16px' }}>
        You can also follow{' '}
        <Link href="https://x.com/dylanokeks" style={{ color: colors.accent }}>@dylanokeks on X</Link>
        {' '}for daily progress.
      </Text>
    </Layout>
  );
}

WaitlistConfirmation.PreviewProps = {
  unsubscribeUrl: 'https://tinyops.cc/api/waitlist/unsubscribe?token=abc123def456',
} satisfies WaitlistConfirmationProps;

export default WaitlistConfirmation;
