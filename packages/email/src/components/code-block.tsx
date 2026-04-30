import { Section, Text } from '@react-email/components';
import { colors, fonts } from './styles';

interface CodeBlockProps {
  children: string;
}

export function CodeBlock({ children }: CodeBlockProps) {
  return (
    <Section
      style={{
        backgroundColor: colors.bgSurface,
        border: `1px solid ${colors.border}`,
        borderRadius: '6px',
        padding: '12px 16px',
        margin: '16px 0',
      }}
    >
      <Text
        style={{
          fontSize: '13px',
          fontWeight: 400,
          lineHeight: '1.5',
          fontFamily: fonts.familyMono,
          color: colors.accentText,
          margin: '0',
          whiteSpace: 'pre-wrap' as const,
          wordBreak: 'break-all' as const,
        }}
      >
        {children}
      </Text>
    </Section>
  );
}
