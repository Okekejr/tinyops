import { colors, text as textStyles } from './styles';

interface InfoRowProps {
  label: string;
  value: string;
  large?: boolean;
  last?: boolean;
}

export function InfoRow({ label, value, large = false, last = false }: InfoRowProps) {
  return (
    <table
      role="presentation"
      cellPadding="0"
      cellSpacing="0"
      width="100%"
      style={{ borderCollapse: 'collapse' as const }}
    >
      <tr>
        <td
          style={{
            width: '12px',
            verticalAlign: 'top' as const,
            paddingTop: '5px',
            paddingBottom: last ? '0' : '16px',
          }}
        >
          <table role="presentation" cellPadding="0" cellSpacing="0" border={0}>
            <tr>
              <td
                style={{
                  width: '4px',
                  height: '4px',
                  backgroundColor: colors.accent,
                  borderRadius: '2px',
                  fontSize: '0',
                  lineHeight: '0',
                }}
              >
                &nbsp;
              </td>
            </tr>
          </table>
        </td>
        <td style={{ paddingBottom: last ? '0' : '16px' }}>
          <div
            style={{
              ...textStyles.label,
              lineHeight: '1',
              margin: '0 0 4px 0',
            }}
          >
            {label}
          </div>
          <div
            style={
              large
                ? { ...textStyles.metric }
                : {
                    fontSize: '14px',
                    fontWeight: 500 as const,
                    lineHeight: '1.4',
                    color: colors.textPrimary,
                  }
            }
          >
            {value}
          </div>
        </td>
      </tr>
    </table>
  );
}
