import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { StepList } from '../components/step-list';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OrgDeletionInitiatedProps {
  orgName: string;
  ownerName: string;
  ownerEmail: string;
  deletionDate: string;
  settingsUrl: string;
  isOwner: boolean;
  recipientName: string;
  unsubscribeUrl?: string | null;
}

export function OrgDeletionInitiated({
  orgName,
  ownerName,
  ownerEmail,
  deletionDate,
  settingsUrl,
  isOwner,
  recipientName,
  unsubscribeUrl,
}: OrgDeletionInitiatedProps) {
  return (
    <Layout
      preview={`"${orgName}" is scheduled for deletion on ${deletionDate}.`}
      unsubscribeUrl={unsubscribeUrl}
      category="organization"
    >
      <StatusIndicator status="danger" label="Deletion scheduled" />

      <Text style={text.h1}>Organization deletion initiated</Text>

      <Text style={text.body}>
        {isOwner
          ? `Hey ${recipientName}, you have scheduled "${orgName}" for deletion.`
          : `Hey ${recipientName}, the organization "${orgName}" has been scheduled for deletion by ${ownerName}.`}
        {' '}All data will be permanently deleted on {deletionDate}.
      </Text>

      <AlertBox severity="danger" title="What this means for you">
        Your access to {orgName} will be revoked on {deletionDate}. Your
        personal TinyOps account is NOT affected. If you need to save any work
        from {orgName}, you have until {deletionDate} to do so.
      </AlertBox>

      <Text style={text.h3}>What happens next</Text>
      <StepList
        steps={[
          `Organization remains accessible during the 30-day grace period (subscription cancelled, free plan limits apply)`,
          `The owner can cancel deletion at any time before ${deletionDate}`,
          `After ${deletionDate}, all data is permanently destroyed`,
        ]}
      />

      {isOwner ? (
        <CtaButton href={settingsUrl}>View Organization Settings</CtaButton>
      ) : (
        <CtaButton href={`mailto:${ownerEmail}`}>
          {`Contact ${ownerName}`}
        </CtaButton>
      )}

      <Text style={text.caption}>
        This email serves as confirmation of the deletion request for GDPR
        compliance.
      </Text>
    </Layout>
  );
}

OrgDeletionInitiated.PreviewProps = {
  orgName: 'Acme Corp',
  ownerName: 'Emmanuel',
  ownerEmail: 'emmanuel@acme.io',
  deletionDate: 'June 3, 2026',
  settingsUrl: 'https://tinyops.cc/settings?tab=danger',
  isOwner: false,
  recipientName: 'Alex',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies OrgDeletionInitiatedProps;

export default OrgDeletionInitiated;
