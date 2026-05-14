import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text, colors } from '../components/styles';

export interface RuleExecutionProps {
  ruleName: string;
  body: string;
  firedAt: string;
  repoName?: string;
  executionUrl?: string;
  orgName: string;
  appUrl: string;
}

export function RuleExecution({
  ruleName,
  body,
  firedAt,
  repoName,
  executionUrl,
  orgName,
  appUrl,
}: RuleExecutionProps) {
  return (
    <Layout
      preview={`Rule notification: ${ruleName}`}
      orgName={orgName}
    >
      <Text style={{ ...text.h3, margin: '0 0 4px 0' }}>Rule notification</Text>
      <Text style={text.h1}>{ruleName}</Text>
      {body.split('\n\n').map((paragraph, i) => (
        <Text key={i} style={text.body}>{paragraph.replace(/\n/g, ' ')}</Text>
      ))}

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <InfoRow label="Fired" value={firedAt} last={!repoName} />
        {repoName && (
          <InfoRow label="Repository" value={repoName} last />
        )}
      </DataCard>

      {executionUrl && (
        <CtaButton href={executionUrl}>View in TinyOps</CtaButton>
      )}

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Sent by TinyOps on behalf of {orgName}.{' '}
        <Link href={appUrl} style={{ color: colors.accentText, textDecoration: 'underline' }}>
          What&apos;s TinyOps?
        </Link>
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '4px 0 0 0', color: colors.textMuted }}>
        To stop receiving these notifications, contact {orgName}.
      </Text>
    </Layout>
  );
}

RuleExecution.PreviewProps = {
  ruleName: 'Notify on deploy failure',
  body: 'Deployment to production failed.\n\nService: api-gateway\nError: Health check timeout after 30s\n\nPlease investigate.',
  firedAt: 'Apr 30, 2026 at 4:12 PM PST',
  repoName: 'tinyops/api-gateway',
  executionUrl: 'https://tinyops.cc/rules/rule_abc123/executions/exec_xyz',
  orgName: 'TinyOps HQ',
  appUrl: 'https://tinyops.cc',
} satisfies RuleExecutionProps;

export default RuleExecution;
