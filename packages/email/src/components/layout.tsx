import {
  Html,
  Head,
  Preview,
  Body,
  Container,
  Section,
  Text,
  Link,
  Hr,
} from '@react-email/components';
import type { ReactNode } from 'react';
import { colors, fonts, hr as hrStyle, text as textStyles } from './styles';
import { EmailLogo } from './logo';

export interface FrequencyOptions {
  current: 'immediate' | 'daily_digest';
  immediateUrl: string;
  digestUrl: string;
  disableUrl: string;
}

interface LayoutProps {
  preview: string;
  children: ReactNode;
  unsubscribeUrl?: string | null;
  category?: string;
  orgName?: string;
  roleName?: string;
  frequencyOptions?: FrequencyOptions | null;
  isResend?: boolean;
}

export function Layout({
  preview,
  children,
  unsubscribeUrl,
  category,
  orgName,
  roleName,
  frequencyOptions,
  isResend,
}: LayoutProps) {
  return (
    <Html lang="en" dir="ltr">
      <Head>
        <meta name="color-scheme" content="dark" />
        <meta name="supported-color-schemes" content="dark" />
        <style
          dangerouslySetInnerHTML={{
            __html: `
              :root { color-scheme: dark; }
              @media (prefers-color-scheme: light) {
                .email-body { background-color: #F8FAFC !important; }
                .email-container { background-color: #FFFFFF !important; }
                .email-text-primary { color: #1A1A1F !important; }
                .email-text-default { color: #525252 !important; }
                .email-text-secondary { color: #71717B !important; }
              }
            `,
          }}
        />
      </Head>
      <Preview>{preview}</Preview>
      <Body className="email-body" style={body}>
        <Container className="email-container" style={container}>
          <Section style={header}>
            <EmailLogo size="md" />
          </Section>

          <Section style={content}>{children}</Section>

          {isResend && (
            <Section style={content}>
              <Text style={resendNote}>
                This alert was re-sent to ensure delivery during a brief system recovery period.
              </Text>
            </Section>
          )}

          <Hr style={hrStyle} />
          <Section style={footer}>
            <Text style={footerBrand}>
              <EmailLogo size="sm" />
            </Text>
            <Text style={footerTagline}>
              DevOps automation for engineering teams
            </Text>
            <Text style={footerLinks}>
              {unsubscribeUrl && (
                <>
                  <Link href={unsubscribeUrl} style={footerLink}>
                    Manage preferences
                  </Link>
                  {' · '}
                </>
              )}
              <Link href="mailto:hello@tinyops.cc?subject=TinyOps%20Support%20Request&body=Hi%20TinyOps%20team%2C%0A%0AI%20need%20help%20with%3A%0A%0A" style={footerLink}>
                Support
              </Link>
              {' · '}
              <Link href="https://docs.tinyops.cc" style={footerLink}>
                Docs
              </Link>
            </Text>
            {orgName && roleName && (
              <Text style={footerExplanation}>
                You&apos;re receiving this because you&apos;re {roleName} of {orgName}.
              </Text>
            )}
            {unsubscribeUrl && category && (
              <Text style={{ ...footerExplanation, margin: '4px 0 0 0' }}>
                <Link href={unsubscribeUrl} style={footerLink}>
                  Unsubscribe from {category}
                </Link>
              </Text>
            )}
            {frequencyOptions && category && (
              <Text style={{ ...footerExplanation, margin: '8px 0 0 0' }}>
                {'Receive '}
                {category}
                {': '}
                {frequencyOptions.current === 'immediate' ? (
                  <span style={{ color: colors.textPrimary, fontWeight: 500 }}>Immediate</span>
                ) : (
                  <Link href={frequencyOptions.immediateUrl} style={footerLink}>Immediate</Link>
                )}
                {' · '}
                {frequencyOptions.current === 'daily_digest' ? (
                  <span style={{ color: colors.textPrimary, fontWeight: 500 }}>Daily</span>
                ) : (
                  <Link href={frequencyOptions.digestUrl} style={footerLink}>Daily</Link>
                )}
                {' · '}
                <Link href={frequencyOptions.disableUrl} style={footerLink}>Never</Link>
              </Text>
            )}
            {!unsubscribeUrl && (
              <Text style={footerExplanation}>
                Manage preferences after joining.
              </Text>
            )}
            <Text style={footerLegal}>
              &copy; {new Date().getFullYear()} TinyOps. All rights reserved.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const body: React.CSSProperties = {
  backgroundColor: colors.bgPage,
  fontFamily: fonts.family,
  margin: '0',
  padding: '0',
};

const container: React.CSSProperties = {
  maxWidth: '520px',
  margin: '0 auto',
  backgroundColor: colors.bgPage,
};

const header: React.CSSProperties = {
  padding: '40px 32px 32px 32px',
};

const content: React.CSSProperties = {
  padding: '0 32px',
};

const footer: React.CSSProperties = {
  padding: '32px',
  textAlign: 'center' as const,
};

const footerBrand: React.CSSProperties = {
  fontSize: '12px',
  margin: '0 0 4px 0',
  textAlign: 'center' as const,
};

const footerTagline: React.CSSProperties = {
  ...textStyles.caption,
  fontSize: '11px',
  textAlign: 'center' as const,
  margin: '0 0 16px 0',
};

const footerLinks: React.CSSProperties = {
  fontSize: '11px',
  color: colors.accentText,
  textAlign: 'center' as const,
  margin: '0 0 16px 0',
  lineHeight: '1.6',
};

const footerLink: React.CSSProperties = {
  color: colors.accentText,
  textDecoration: 'underline',
};

const footerExplanation: React.CSSProperties = {
  ...textStyles.caption,
  fontSize: '11px',
  textAlign: 'center' as const,
  margin: '0 0 4px 0',
};

const footerLegal: React.CSSProperties = {
  ...textStyles.caption,
  fontSize: '10px',
  color: colors.textMuted,
  textAlign: 'center' as const,
  margin: '16px 0 0 0',
};

const resendNote: React.CSSProperties = {
  fontSize: '12px',
  color: colors.textMuted,
  fontStyle: 'italic',
  margin: '12px 0 0 0',
};
