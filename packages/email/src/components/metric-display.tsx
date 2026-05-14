import { Section, Text } from '@react-email/components';
import { colors, text as textStyles } from './styles';

interface MetricDisplayProps {
  value: string;
  caption: string;
  delta?: string;
  deltaDirection?: 'up' | 'down';
}

export function MetricDisplay({ value, caption, delta, deltaDirection }: MetricDisplayProps) {
  return (
    <Section style={{ textAlign: 'center' as const, margin: '24px 0' }}>
      <Text style={{ ...textStyles.metric, textAlign: 'center' as const }}>
        {value}
      </Text>
      <Text
        style={{
          ...textStyles.caption,
          textAlign: 'center' as const,
          margin: '4px 0 0 0',
        }}
      >
        {caption}
      </Text>
      {delta && (
        <Text
          style={{
            fontSize: '12px',
            fontWeight: 500,
            color: deltaDirection === 'up' ? colors.success : colors.danger,
            textAlign: 'center' as const,
            margin: '4px 0 0 0',
          }}
        >
          {delta}
        </Text>
      )}
    </Section>
  );
}
