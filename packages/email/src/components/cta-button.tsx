import { Section, Button, Text } from '@react-email/components';
import { colors, text as textStyles } from './styles';

interface CtaButtonProps {
  href: string;
  children: string;
  variant?: 'primary' | 'secondary';
  showUrl?: boolean;
}

export function CtaButton({ href, children, variant = 'primary', showUrl = false }: CtaButtonProps) {
  const isPrimary = variant === 'primary';
  return (
    <Section style={{ textAlign: 'center' as const, padding: '32px 0 8px 0' }}>
      <Button
        href={href}
        style={
          isPrimary
            ? {
                backgroundColor: colors.accent,
                color: colors.bgPage,
                borderRadius: '6px',
                padding: '14px 32px',
                fontSize: '14px',
                fontWeight: 600,
                letterSpacing: '0.01em',
                textDecoration: 'none',
                textAlign: 'center' as const,
                display: 'inline-block' as const,
              }
            : {
                backgroundColor: 'transparent',
                color: colors.textDefault,
                border: `1px solid ${colors.border}`,
                borderRadius: '6px',
                padding: '12px 24px',
                fontSize: '13px',
                fontWeight: 500,
                letterSpacing: '0.01em',
                textDecoration: 'none',
                textAlign: 'center' as const,
                display: 'inline-block' as const,
              }
        }
      >
        {children}
      </Button>
      {showUrl && (
        <Text
          style={{
            ...textStyles.caption,
            margin: '12px 0 0 0',
            textAlign: 'center' as const,
            fontFamily: "'Geist Mono', 'SF Mono', monospace",
            fontSize: '11px',
            wordBreak: 'break-all' as const,
          }}
        >
          {href}
        </Text>
      )}
    </Section>
  );
}
