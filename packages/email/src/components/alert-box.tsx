import { Section, Text } from '@react-email/components';
import { colors } from './styles';
import type { ReactNode } from 'react';

type Severity = 'danger' | 'warning' | 'info';

interface AlertBoxProps {
  severity: Severity;
  title: string;
  children: ReactNode;
}

const severityStyles: Record<Severity, { border: string; bg: string; titleColor: string }> = {
  danger: { border: colors.danger, bg: colors.dangerBg, titleColor: colors.danger },
  warning: { border: colors.warning, bg: colors.warningBg, titleColor: colors.warning },
  info: { border: colors.info, bg: colors.infoBg, titleColor: colors.info },
};

export function AlertBox({ severity, title, children }: AlertBoxProps) {
  const styles = severityStyles[severity];
  return (
    <Section
      style={{
        borderLeft: `3px solid ${styles.border}`,
        backgroundColor: styles.bg,
        padding: '16px 20px',
        borderRadius: '0 6px 6px 0',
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
        {title}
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
