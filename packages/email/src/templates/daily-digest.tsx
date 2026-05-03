import { Text, Link, Section, Row, Column } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text, colors } from '../components/styles';

export interface DigestSection {
  category: string;
  label: string;
  items: Array<{ title: string; detail: string; url?: string; severity?: string }>;
  overflowCount?: number;
}

export interface DailyDigestProps {
  firstName: string;
  date: string;
  sections: DigestSection[];
  appUrl: string;
  unsubscribeUrl?: string | null;
  overflowTotal?: number;
}

const SEVERITY_DOTS: Record<string, string> = {
  danger: '●',
  warning: '●',
  info: '●',
  success: '●',
};

const SEVERITY_DOT_COLORS: Record<string, string> = {
  danger: '#ef4444',
  warning: '#f59e0b',
  info: '#60a5fa',
  success: '#34d399',
};

export function DailyDigest({
  firstName,
  date,
  sections,
  appUrl,
  unsubscribeUrl,
  overflowTotal,
}: DailyDigestProps) {
  const totalItems = sections.reduce(
    (sum, s) => sum + s.items.length + (s.overflowCount ?? 0),
    0,
  );

  const summaryParts = sections.map(
    (s) => `${s.items.length + (s.overflowCount ?? 0)} ${s.label.toLowerCase()}`,
  );

  return (
    <Layout
      preview={`${totalItems} notification${totalItems !== 1 ? 's' : ''} from today`}
      unsubscribeUrl={unsubscribeUrl}
      category="daily digest"
    >
      <Text style={text.h1}>Daily digest</Text>
      <Text style={{ ...text.label, margin: '0 0 16px 0' }}>{date}</Text>

      {/* Summary bar */}
      <Section style={{ margin: '0 0 24px 0', padding: '12px 16px', backgroundColor: '#1a1a2e', borderRadius: '8px' }}>
        <Text style={{ ...text.bodySmall, margin: 0, color: colors.textSecondary }}>
          {summaryParts.join(' | ')}
        </Text>
      </Section>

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
          {section.items.map((item, j) => {
            const dotColor = SEVERITY_DOT_COLORS[item.severity ?? 'info'] ?? SEVERITY_DOT_COLORS.info;
            return (
              <Row key={j} style={{ marginBottom: '8px' }}>
                <Column style={{ width: '16px', verticalAlign: 'top' }}>
                  <Text style={{ margin: 0, fontSize: '10px', lineHeight: '18px', color: dotColor }}>
                    {SEVERITY_DOTS[item.severity ?? 'info'] ?? SEVERITY_DOTS.info}
                  </Text>
                </Column>
                <Column>
                  <Text style={{ ...text.bodySmall, margin: 0 }}>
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
                </Column>
              </Row>
            );
          })}
          {section.overflowCount != null && section.overflowCount > 0 && (
            <Text style={{ ...text.caption, margin: '4px 0 0 0' }}>
              <Link
                href={`${appUrl}/notifications?category=${section.category}`}
                style={{ color: colors.accentText, textDecoration: 'underline' }}
              >
                View all {section.items.length + section.overflowCount} in dashboard &rarr;
              </Link>
            </Text>
          )}
        </div>
      ))}

      {overflowTotal != null && (
        <Section style={{ padding: '12px 0', borderTop: `1px solid ${colors.borderSubtle}` }}>
          <Text style={{ ...text.caption, margin: 0, color: colors.textSecondary }}>
            Showing your {totalItems} most recent alerts.
            You have {overflowTotal} total pending notifications.{' '}
            <Link href={`${appUrl}/notifications`} style={{ color: colors.accentText }}>
              View all in TinyOps
            </Link>
          </Text>
        </Section>
      )}

      <CtaButton href={`${appUrl}/dashboard`}>
        View all in dashboard
      </CtaButton>

      <Text style={{ ...text.caption, margin: '24px 0 0 0', color: colors.textTertiary }}>
        You&apos;re receiving this because your email frequency for these categories is set to &quot;Daily Digest.&quot;
      </Text>
    </Layout>
  );
}

DailyDigest.PreviewProps = {
  firstName: 'Emmanuel',
  date: 'May 1, 2026',
  sections: [
    {
      category: 'pr_health',
      label: 'PR Health',
      items: [
        {
          title: 'PR #42 has been open for 6 days',
          detail: 'tinyops/api-gateway',
          url: 'https://github.com/tinyops/api-gateway/pull/42',
          severity: 'warning',
        },
        {
          title: 'PR #56 has 847 lines changed',
          detail: 'Consider splitting. tinyops/web',
          url: 'https://github.com/tinyops/web/pull/56',
          severity: 'warning',
        },
      ],
      overflowCount: 3,
    },
    {
      category: 'rule_alerts',
      label: 'Rule Alerts',
      items: [
        {
          title: 'Auto-scale staging failed (x3)',
          detail: 'Connection timeout after 5s',
          severity: 'danger',
        },
      ],
    },
  ],
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies DailyDigestProps;

export default DailyDigest;
