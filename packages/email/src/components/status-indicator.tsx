import { Text } from '@react-email/components';
import { colors } from './styles';

type Status = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

interface StatusIndicatorProps {
  status: Status;
  label: string;
}

const statusIcons: Record<Status, string> = {
  success: '✓',
  warning: '⚠',
  danger: '✕',
  info: 'ℹ',
  neutral: '●',
};

const iconColors: Record<Status, string> = {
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
      <span style={{ color: iconColors[status], fontSize: '10px' }}>
        {statusIcons[status]}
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
