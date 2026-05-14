import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OwnershipTransferredProps {
  orgName: string;
  previousOwnerName: string;
  transferDate: string;
  settingsUrl: string;
  unsubscribeUrl?: string | null;
}

export function OwnershipTransferred({
  orgName,
  previousOwnerName,
  transferDate,
  settingsUrl,
  unsubscribeUrl,
}: OwnershipTransferredProps) {
  return (
    <Layout
      preview={`You are now the owner of "${orgName}".`}
      unsubscribeUrl={unsubscribeUrl}
      category="organization"
    >
      <StatusIndicator status="info" label="Ownership transferred" />

      <Text style={text.h1}>Ownership transferred</Text>

      <Text style={text.body}>
        {previousOwnerName} has transferred ownership of &ldquo;{orgName}&rdquo;
        to you on {transferDate}.
      </Text>

      <AlertBox severity="info" title="What this means">
        As owner, you manage billing, can delete the organization, and control
        team access. {previousOwnerName} is now an admin.
      </AlertBox>

      <CtaButton href={settingsUrl}>View Organization Settings</CtaButton>
    </Layout>
  );
}

OwnershipTransferred.PreviewProps = {
  orgName: 'Acme Corp',
  previousOwnerName: 'Emmanuel',
  transferDate: 'May 4, 2026',
  settingsUrl: 'https://tinyops.cc/settings?tab=danger',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies OwnershipTransferredProps;

export default OwnershipTransferred;
