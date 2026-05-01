import { Section } from '@react-email/components';
import type { ReactNode } from 'react';

interface DataCardProps {
  children: ReactNode;
}

export function DataCard({ children }: DataCardProps) {
  return (
    <Section style={{ margin: '24px 0' }}>
      {children}
    </Section>
  );
}
