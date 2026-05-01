import { Section, Text } from '@react-email/components';
import { colors, text as textStyles } from './styles';

interface ProgressBarProps {
  percentage: number;
  label?: string;
  detail?: string;
  color?: string;
}

export function ProgressBar({ percentage, label, detail, color }: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, percentage));
  const autoColor = clamped >= 90 ? colors.danger : clamped >= 70 ? colors.warning : colors.accent;
  const fillColor = color ?? autoColor;

  const showFill = clamped > 0;
  const showEmpty = clamped < 100;

  return (
    <Section style={{ margin: '16px 0' }}>
      {label && (
        <Text style={{ ...textStyles.label, margin: '0 0 8px 0' }}>{label}</Text>
      )}
      <table
        role="presentation"
        cellPadding="0"
        cellSpacing="0"
        width="100%"
        style={{ borderCollapse: 'collapse' as const }}
      >
        <tr>
          {showFill && (
            <td
              style={{
                backgroundColor: fillColor,
                width: `${clamped}%`,
                height: '6px',
                borderRadius: showEmpty ? '3px 0 0 3px' : '3px',
              }}
            />
          )}
          {showEmpty && (
            <td
              style={{
                backgroundColor: colors.bgElevated,
                width: `${100 - clamped}%`,
                height: '6px',
                borderRadius: showFill ? '0 3px 3px 0' : '3px',
              }}
            />
          )}
        </tr>
      </table>
      {detail && (
        <Text style={{ ...textStyles.caption, margin: '6px 0 0 0' }}>{detail}</Text>
      )}
    </Section>
  );
}
