import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface PreferenceChangeAlertProps {
  userName: string;
  categories: string[];
  timestamp: string;
  resetUrl: string;
  securityUrl: string;
  revokeUrl: string;
  undoUrl?: string | null;
  unsubscribeUrl?: string | null;
}

export function PreferenceChangeAlert({
  userName,
  categories,
  timestamp,
  resetUrl,
  securityUrl,
  revokeUrl,
  undoUrl,
  unsubscribeUrl,
}: PreferenceChangeAlertProps) {
  const categoryCount = categories.length;
  const formattedDate = new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <Layout
      preview={`${categoryCount} notification ${categoryCount === 1 ? 'category was' : 'categories were'} disabled via an email link.`}
      unsubscribeUrl={unsubscribeUrl}
      category="security"
    >
      <StatusIndicator status="warning" label="Preferences changed" />

      <Text style={text.h1}>Your notification preferences were changed</Text>

      <Text style={text.body}>
        Hi {userName}, {categoryCount} notification{' '}
        {categoryCount === 1 ? 'category was' : 'categories were'} just disabled
        via an email unsubscribe link:
      </Text>

      <Text style={text.body}>
        {categories.map((cat) => `• ${cat.replace(/_/g, ' ')}`).join('\n')}
      </Text>

      <Text style={text.caption}>Changed on {formattedDate}</Text>

      <Text style={text.body}>
        If you made this change, no action needed.
      </Text>

      {undoUrl && (
        <Text style={text.body}>
          Changed by mistake?{' '}
          <a href={undoUrl} style={{ color: '#6366f1' }}>
            Undo this change
          </a>{' '}
          (available for 7 days).
        </Text>
      )}

      <AlertBox severity="warning" title="Didn't do this?">
        If you didn't make this change, you can re-enable notifications in your
        settings, revoke all unsubscribe links, or review recent account activity.
      </AlertBox>

      <CtaButton href={resetUrl}>View my preferences</CtaButton>

      <Text style={text.body}>
        Or{' '}
        <a href={revokeUrl} style={{ color: '#6366f1' }}>
          revoke unsubscribe links
        </a>{' '}
        /{' '}
        <a href={securityUrl} style={{ color: '#6366f1' }}>
          review security activity
        </a>
      </Text>

      <Text style={text.caption}>
        You will receive this alert at most once per hour, even if multiple
        changes are made.
      </Text>
    </Layout>
  );
}

PreferenceChangeAlert.PreviewProps = {
  userName: 'Emmanuel',
  categories: ['rule_alerts'],
  timestamp: new Date().toISOString(),
  resetUrl: 'https://tinyops.cc/app/settings/notifications',
  securityUrl: 'https://tinyops.cc/app/settings/account',
  revokeUrl: 'https://tinyops.cc/app/settings/notifications?action=revoke',
  undoUrl: 'https://tinyops.cc/unsubscribe/abc123/confirm?category=rule_alerts&frequency=immediate',
  unsubscribeUrl: null,
} satisfies PreferenceChangeAlertProps;

export default PreferenceChangeAlert;
