import { Section, Text } from '@react-email/components';
import { text as textStyles } from './styles';

interface InfoRowProps {
  label: string;
  value: string;
  large?: boolean;
}

export function InfoRow({ label, value, large = false }: InfoRowProps) {
  return (
    <Section style={{ padding: '10px 0' }}>
      <Text style={textStyles.label}>{label}</Text>
      <Text style={large ? textStyles.metric : { ...textStyles.body, margin: '4px 0 0 0', fontWeight: 500 }}>
        {value}
      </Text>
    </Section>
  );
}
