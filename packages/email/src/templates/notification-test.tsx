import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface NotificationTestProps {
  firstName: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function NotificationTest({
  firstName,
  appUrl,
  unsubscribeUrl,
}: NotificationTestProps) {
  return (
    <Layout
      preview="Your email notifications are working correctly."
      unsubscribeUrl={unsubscribeUrl}
      category="test"
    >
      <Text style={text.heading}>Test notification</Text>
      <Text style={text.body}>
        Hi {firstName}, this is a test notification from TinyOps. If you
        received this, your email notifications are working correctly.
      </Text>
      <Text style={text.body}>
        You can configure which notifications you receive in your notification
        settings.
      </Text>
      <CtaButton href={`${appUrl}/settings?tab=notifications`}>
        Notification settings
      </CtaButton>
    </Layout>
  );
}

export default NotificationTest;
