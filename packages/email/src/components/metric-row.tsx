import { Section } from '@react-email/components';
import { colors, text as textStyles } from './styles';

interface Metric {
  value: string;
  label: string;
  color?: string;
}

interface MetricRowProps {
  metrics: Metric[];
}

export function MetricRow({ metrics }: MetricRowProps) {
  const colWidth = `${Math.floor(100 / metrics.length)}%`;
  return (
    <Section style={{ margin: '24px 0' }}>
      <table
        role="presentation"
        cellPadding="0"
        cellSpacing="0"
        width="100%"
        style={{ borderCollapse: 'collapse' as const }}
      >
        <tr>
          {metrics.map((m, i) => (
            <td
              key={i}
              width={colWidth}
              valign="top"
              style={{ textAlign: 'center' as const, padding: '0 8px' }}
            >
              <div
                style={{
                  ...textStyles.metric,
                  color: m.color ?? colors.textPrimary,
                }}
              >
                {m.value}
              </div>
              <div
                style={{
                  ...textStyles.label,
                  margin: '4px 0 0 0',
                  textAlign: 'center' as const,
                }}
              >
                {m.label}
              </div>
            </td>
          ))}
        </tr>
      </table>
    </Section>
  );
}
