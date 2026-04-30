import { Text } from '@react-email/components';
import { colors } from './styles';

type Status = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

interface StatusIndicatorProps {
  status: Status;
  label: string;
}

const dotColors: Record<Status, string> = {
  success: colors.success,
  warning: colors.warning,
  danger: colors.danger,
  info: colors.info,
  neutral: colors.textTertiary,
};

const labelColors: Record<Status, string> = {
  success: colors.success,
  warning: colors.warning,
  danger: colors.danger,
  info: colors.info,
  neutral: colors.textSecondary,
};

export function StatusIndicator({ status, label }: StatusIndicatorProps) {
  return (
    <Text style={{ margin: '0 0 20px 0' }}>
      <span style={{ color: dotColors[status], fontSize: '8px' }}>
        &#9679;
      </span>
      {'  '}
      <span
        style={{
          fontSize: '11px',
          fontWeight: 500,
          color: labelColors[status],
          textTransform: 'uppercase' as const,
          letterSpacing: '0.08em',
        }}
      >
        {label}
      </span>
    </Text>
  );
}
