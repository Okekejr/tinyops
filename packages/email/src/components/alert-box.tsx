import { Section, Text } from '@react-email/components';
import { colors } from './styles';
import type { ReactNode } from 'react';

type Severity = 'danger' | 'warning' | 'info';

interface AlertBoxProps {
  severity: Severity;
  title: string;
  children: ReactNode;
}

const severityStyles: Record<Severity, { border: string; bg: string; titleColor: string; icon: string }> = {
  danger: { border: colors.danger, bg: colors.dangerBg, titleColor: colors.danger, icon: '✕' },
  warning: { border: colors.warning, bg: colors.warningBg, titleColor: colors.warning, icon: '⚠' },
  info: { border: colors.info, bg: colors.infoBg, titleColor: colors.info, icon: 'ℹ' },
};

export function AlertBox({ severity, title, children }: AlertBoxProps) {
  const styles = severityStyles[severity];
  return (
    <Section
      style={{
        backgroundColor: styles.bg,
        border: `1px solid ${styles.border}`,
        padding: '16px 20px',
        borderRadius: '8px',
        margin: '24px 0',
      }}
    >
      <Text
        style={{
          fontSize: '13px',
          fontWeight: 500,
          textTransform: 'uppercase' as const,
          letterSpacing: '0.02em',
          color: styles.titleColor,
          margin: '0 0 8px 0',
        }}
      >
        {styles.icon}{'  '}{title}
      </Text>
      <Text
        style={{
          fontSize: '13px',
          fontWeight: 400,
          color: colors.textDefault,
          lineHeight: '1.6',
          margin: '0',
        }}
      >
        {children}
      </Text>
    </Section>
  );
}
