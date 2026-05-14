import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OrgDeletionCompleteProps {
  orgName: string;
  recipientName: string;
  requestDate: string;
  completionDate: string;
  referenceId: string;
  appUrl: string;
}

export function OrgDeletionComplete({
  orgName,
  recipientName,
  requestDate,
  completionDate,
  referenceId,
  appUrl,
}: OrgDeletionCompleteProps) {
  return (
    <Layout
      preview={`"${orgName}" has been permanently deleted.`}
      category="organization"
    >
      <StatusIndicator status="info" label="Deletion complete" />

      <Text style={text.h1}>Organization deleted</Text>

      <Text style={text.body}>
        Hey {recipientName}, the organization &ldquo;{orgName}&rdquo; has been
        permanently deleted as requested on {requestDate}. The deletion was
        completed on {completionDate}.
      </Text>

      <AlertBox severity="info" title="What was removed">
        All organization data has been permanently erased from our systems,
        including team settings, integrations, rules, policies, audit logs,
        uploaded files (avatars), and data exports. This was performed in
        accordance with GDPR Article 17 (Right to Erasure).
      </AlertBox>

      <Text style={text.body}>
        Your personal TinyOps account is not affected. You can create a new
        organization at any time.
      </Text>

      <CtaButton href={`${appUrl}/onboarding`} variant="secondary">
        Create New Organization
      </CtaButton>

      <Text style={text.caption}>
        This email serves as your GDPR compliance receipt confirming permanent
        data erasure. Reference: {referenceId}
      </Text>
    </Layout>
  );
}

OrgDeletionComplete.PreviewProps = {
  orgName: 'Acme Corp',
  recipientName: 'Emmanuel',
  requestDate: 'May 4, 2026',
  completionDate: 'June 3, 2026',
  referenceId: 'DEL-a1b2c3d4',
  appUrl: 'https://tinyops.cc',
} satisfies OrgDeletionCompleteProps;

export default OrgDeletionComplete;
