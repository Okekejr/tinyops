import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface UnsubscribeLinkRefreshProps {
  token: string;
  frontendUrl: string;
  unsubscribeUrl?: string | null;
}

export function UnsubscribeLinkRefresh({
  token,
  frontendUrl,
  unsubscribeUrl,
}: UnsubscribeLinkRefreshProps) {
  const manageUrl = `${frontendUrl}/unsubscribe/${token}`;

  return (
    <Layout
      preview="Here's your new unsubscribe link"
      unsubscribeUrl={unsubscribeUrl}
      category="security"
    >
      <Text style={text.h1}>Your new unsubscribe link</Text>

      <Text style={text.body}>
        You requested a new link to manage your email notification preferences.
        Click below to update your settings.
      </Text>

      <CtaButton href={manageUrl}>
        Manage preferences
      </CtaButton>

      <Text style={text.caption}>
        This link will expire in 30 days. If you did not request this, you can
        safely ignore this email.
      </Text>
    </Layout>
  );
}

export default UnsubscribeLinkRefresh;
