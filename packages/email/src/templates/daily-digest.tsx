import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text, colors } from '../components/styles';

export interface DigestSection {
  category: string;
  label: string;
  items: Array<{ title: string; detail: string; url?: string }>;
  overflowCount?: number;
}

export interface DailyDigestProps {
  firstName: string;
  date: string;
  sections: DigestSection[];
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function DailyDigest({
  firstName,
  date,
  sections,
  appUrl,
  unsubscribeUrl,
}: DailyDigestProps) {
  const totalItems = sections.reduce(
    (sum, s) => sum + s.items.length + (s.overflowCount ?? 0),
    0,
  );

  return (
    <Layout
      preview={`${totalItems} notification${totalItems !== 1 ? 's' : ''} from today`}
      unsubscribeUrl={unsubscribeUrl}
      category="daily digest"
    >
      <Text style={text.h1}>Daily digest</Text>
      <Text style={{ ...text.label, margin: '0 0 24px 0' }}>{date}</Text>

      <Text style={text.body}>
        Hey {firstName}, here&apos;s what happened since your last digest.
      </Text>

      {sections.map((section, i) => (
        <div key={i}>
          {i > 0 && <Divider />}
          <Text style={{
            ...text.h3,
            margin: '0 0 12px 0',
            backgroundColor: colors.bgRaised,
            display: 'inline-block' as const,
            padding: '4px 10px',
            borderRadius: '4px',
            border: `1px solid ${colors.borderSubtle}`,
          }}>
            {section.label}
            {'  '}
            <span style={{ color: colors.textTertiary, fontWeight: 400 }}>
              {section.items.length + (section.overflowCount ?? 0)}
            </span>
          </Text>
          {section.items.map((item, j) => (
            <Text
              key={j}
              style={{ ...text.bodySmall, margin: '0 0 8px 0' }}
            >
              {item.url ? (
                <Link
                  href={item.url}
                  style={{ color: colors.accentText, textDecoration: 'underline' }}
                >
                  {item.title}
                </Link>
              ) : (
                <span style={{ color: colors.textPrimary }}>{item.title}</span>
              )}
              {item.detail && (
                <>
                  {' — '}
                  <span style={{ color: colors.textSecondary }}>
                    {item.detail}
                  </span>
                </>
              )}
            </Text>
          ))}
          {section.overflowCount != null && section.overflowCount > 0 && (
            <Text
              style={{
                ...text.caption,
                margin: '4px 0 0 0',
              }}
            >
              and {section.overflowCount} more — view all in dashboard
            </Text>
          )}
        </div>
      ))}

      <CtaButton href={`${appUrl}/dashboard`}>
        View all in dashboard
      </CtaButton>
    </Layout>
  );
}

DailyDigest.PreviewProps = {
  firstName: 'Emmanuel',
  date: 'April 30, 2026',
  sections: [
    {
      category: 'pr_health',
      label: 'PR Health',
      items: [
        {
          title: 'PR #42 has been open for 6 days',
          detail: 'tinyops/api-gateway',
          url: 'https://github.com/tinyops/api-gateway/pull/42',
        },
        {
          title: 'PR #56 has 847 lines changed',
          detail: 'Consider splitting. tinyops/web',
          url: 'https://github.com/tinyops/web/pull/56',
        },
      ],
      overflowCount: 3,
    },
    {
      category: 'rule_alerts',
      label: 'Rule Alerts',
      items: [
        {
          title: 'Auto-scale staging failed',
          detail: 'Connection timeout after 5s',
        },
      ],
    },
  ],
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies DailyDigestProps;

export default DailyDigest;
