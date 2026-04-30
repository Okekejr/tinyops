import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface InvitationReminderProps {
  orgName: string;
  role: string;
  token: string;
  expiresAt: string;
  daysLeft: number;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function InvitationReminder({
  orgName,
  role,
  token,
  expiresAt,
  daysLeft,
  appUrl,
  unsubscribeUrl,
}: InvitationReminderProps) {
  return (
    <Layout
      preview={`Your invitation to ${orgName} expires in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}.`}
      unsubscribeUrl={unsubscribeUrl}
      category="team invitation"
    >
      <Text style={text.h1}>Invitation expiring soon</Text>
      <Text style={text.body}>
        You have a pending invitation to join {orgName} on TinyOps.
      </Text>

      <AlertBox severity="warning" title="Expiring soon">
        {`This invitation expires on ${expiresAt} (${daysLeft} day${daysLeft !== 1 ? 's' : ''} left).`}
      </AlertBox>

      <DataCard>
        <InfoRow label="Organization" value={orgName} />
        <Divider />
        <InfoRow label="Your role" value={role.charAt(0).toUpperCase() + role.slice(1)} />
        <Divider />
        <InfoRow label="Expires" value={expiresAt} />
      </DataCard>

      <CtaButton href={`${appUrl}/invite/${token}`}>
        Accept invitation
      </CtaButton>
    </Layout>
  );
}

InvitationReminder.PreviewProps = {
  orgName: 'TinyOps HQ',
  role: 'admin',
  token: 'inv_abc123def456',
  expiresAt: 'May 7, 2026',
  daysLeft: 2,
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: null,
} satisfies InvitationReminderProps;

export default InvitationReminder;
