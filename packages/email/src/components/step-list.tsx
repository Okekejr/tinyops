import { Text } from '@react-email/components';
import { text as textStyles, colors } from './styles';

interface StepListProps {
  steps: string[];
}

export function StepList({ steps }: StepListProps) {
  if (steps.length === 0) return null;

  return (
    <>
      {steps.map((step, i) => (
        <Text
          key={i}
          style={{
            ...textStyles.body,
            margin: i === steps.length - 1 ? '0 0 24px 0' : '0 0 8px 0',
          }}
        >
          <span style={{ color: colors.accent, fontWeight: 600 }}>{i + 1}.</span>
          {' '}
          {step}
        </Text>
      ))}
    </>
  );
}
