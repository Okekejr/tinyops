import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ProductUpdateProps {
  firstName: string;
  title: string;
  summary: string;
  category: string;
  featureUrl: string;
  changelogUrl: string;
  unsubscribeUrl?: string | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  feature: 'New Feature',
  improvement: 'Improvement',
  fix: 'Bug Fix',
  integration: 'Integration',
  security: 'Security',
};

export function ProductUpdate({
  firstName,
  title,
  summary,
  category,
  featureUrl,
  changelogUrl,
  unsubscribeUrl,
}: ProductUpdateProps) {
  return (
    <Layout
      preview={`New in TinyOps: ${title}`}
      unsubscribeUrl={unsubscribeUrl}
      category="product updates"
    >
      <Text style={text.h1}>We shipped something new</Text>

      <Text style={{ ...text.body, marginBottom: '16px' }}>
        Hi {firstName}, here&apos;s what&apos;s new in TinyOps:
      </Text>

      <DataCard>
        <InfoRow label="Type" value={CATEGORY_LABELS[category] ?? category} />
        <InfoRow label="Update" value={title} last />
      </DataCard>

      <Text style={{ ...text.body, marginTop: '16px', marginBottom: '24px' }}>
        {summary}
      </Text>

      <CtaButton href={featureUrl}>Try it now</CtaButton>

      <Text style={{ ...text.caption, textAlign: 'center' as const, marginTop: '16px' }}>
        <a href={changelogUrl} style={{ color: '#999', textDecoration: 'underline' }}>
          View all updates
        </a>
      </Text>
    </Layout>
  );
}

ProductUpdate.PreviewProps = {
  firstName: 'Alex',
  title: 'Shadow mode for rules',
  summary: 'Test rules safely before going live. See what would happen without taking action.',
  category: 'feature',
  featureUrl: 'https://tinyops.cc/rules',
  changelogUrl: 'https://tinyops.cc/changelog',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ProductUpdateProps;

export default ProductUpdate;
