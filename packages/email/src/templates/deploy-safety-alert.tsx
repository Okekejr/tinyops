import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CodeBlock } from '../components/code-block';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface DeploySafetyAlertProps {
  severity: 'warning' | 'danger';
  deployerName: string;
  serviceName: string;
  environment: string;
  commitSha: string;
  riskReason: string;
  deployedAt: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function DeploySafetyAlert({
  severity,
  deployerName,
  serviceName,
  environment,
  commitSha,
  riskReason,
  deployedAt,
  appUrl,
  unsubscribeUrl,
}: DeploySafetyAlertProps) {
  return (
    <Layout
      preview={`Risky deployment detected: ${serviceName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="Deploy Safety"
    >
      <StatusIndicator status={severity} label={severity === 'danger' ? 'High risk deploy' : 'Deploy warning'} />
      <Text style={text.h1}>Deployment needs attention</Text>

      <DataCard>
        <InfoRow label="Deployed by" value={deployerName} />
        <Divider />
        <InfoRow label="Service" value={serviceName} />
        <Divider />
        <InfoRow label="Environment" value={environment} />
        <Divider />
        <InfoRow label="Deployed at" value={deployedAt} />
      </DataCard>

      <CodeBlock>{commitSha}</CodeBlock>

      <AlertBox severity={severity} title="Risk detected">
        {riskReason}
      </AlertBox>

      <CtaButton href={`${appUrl}/dashboard/deploy-safety`}>
        Review deployment
      </CtaButton>
    </Layout>
  );
}

DeploySafetyAlert.PreviewProps = {
  severity: 'warning',
  deployerName: 'Emmanuel',
  serviceName: 'api-gateway',
  environment: 'production',
  commitSha: 'a1b2c3d4e5f6',
  riskReason: 'Deployment to production on Friday after 4:00 PM. Consider waiting until Monday.',
  deployedAt: 'Apr 30, 2026 at 5:15 PM PST',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies DeploySafetyAlertProps;

export default DeploySafetyAlert;
