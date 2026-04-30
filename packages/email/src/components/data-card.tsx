import { Section } from '@react-email/components';
import { colors, spacing } from './styles';
import type { ReactNode } from 'react';

interface DataCardProps {
  children: ReactNode;
}

export function DataCard({ children }: DataCardProps) {
  return (
    <Section
      style={{
        backgroundColor: colors.bgRaised,
        border: `1px solid ${colors.border}`,
        borderRadius: '8px',
        padding: spacing.cardPadding,
        margin: '24px 0',
      }}
    >
      {children}
    </Section>
  );
}
