import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface TeamInvitationProps {
  inviterName: string;
  orgName: string;
  role: string;
  token: string;
  expiresAt: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function TeamInvitation({
  inviterName,
  orgName,
  role,
  token,
  expiresAt,
  appUrl,
  unsubscribeUrl,
}: TeamInvitationProps) {
  return (
    <Layout
      preview={`Join ${orgName} as ${role} on TinyOps`}
      unsubscribeUrl={unsubscribeUrl}
      category="team invitation"
    >
      <Text style={text.h1}>You&apos;ve been invited</Text>
      <Text style={text.body}>
        {inviterName} invited you to join {orgName} as {role}.
      </Text>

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

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '16px 0 0 0' }}>
        This invitation expires on {expiresAt}.
      </Text>
    </Layout>
  );
}

TeamInvitation.PreviewProps = {
  inviterName: 'Emmanuel',
  orgName: 'TinyOps HQ',
  role: 'admin',
  token: 'inv_abc123def456',
  expiresAt: 'May 7, 2026',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: null,
} satisfies TeamInvitationProps;

export default TeamInvitation;
