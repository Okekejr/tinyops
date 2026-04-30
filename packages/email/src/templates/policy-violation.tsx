import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CodeBlock } from '../components/code-block';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface PolicyViolationProps {
  severity: 'warning' | 'danger';
  policyName: string;
  repoName: string;
  prNumber: number;
  enforcementLevel: string;
  violationMessage: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function PolicyViolation({
  severity,
  policyName,
  repoName,
  prNumber,
  enforcementLevel,
  violationMessage,
  appUrl,
  unsubscribeUrl,
}: PolicyViolationProps) {
  return (
    <Layout
      preview={`Policy violation: ${policyName} on ${repoName}`}
      unsubscribeUrl={unsubscribeUrl}
      category="policy violations"
    >
      <StatusIndicator status={severity} label="Policy violation" />
      <Text style={text.h1}>Policy check failed</Text>

      <DataCard>
        <InfoRow label="Policy" value={policyName} />
        <Divider />
        <InfoRow label="Repository" value={repoName} />
        <Divider />
        <InfoRow label="PR" value={`#${prNumber}`} />
        <Divider />
        <InfoRow label="Enforcement" value={enforcementLevel} />
      </DataCard>

      <CodeBlock>{violationMessage.slice(0, 500)}</CodeBlock>

      <CtaButton href={`${appUrl}/policies`}>
        View violation details
      </CtaButton>
    </Layout>
  );
}

PolicyViolation.PreviewProps = {
  severity: 'danger',
  policyName: 'Require tests on all PRs',
  repoName: 'tinyops/api-gateway',
  prNumber: 142,
  enforcementLevel: 'Block',
  violationMessage: 'No test files were modified in this PR. Policy requires at least one test file change for PRs modifying src/ directories.',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies PolicyViolationProps;

export default PolicyViolation;
