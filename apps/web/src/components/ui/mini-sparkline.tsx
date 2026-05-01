'use client';

interface MiniSparklineProps {
  data: number[];
  color?: string;
  width?: number;
  height?: number;
  showDot?: boolean;
}

function getTrendDirection(data: number[]): string {
  if (data.length < 2) return 'Stable';
  const first = data[0];
  const last = data[data.length - 1];
  if (last > first * 1.05) return 'Rising';
  if (last < first * 0.95) return 'Falling';
  return 'Stable';
}

export function MiniSparkline({
  data,
  color = 'rgb(var(--emerald-3))',
  width = 80,
  height = 24,
  showDot = true,
}: MiniSparklineProps) {
  if (data.length === 0) return null;
  if (data.length === 1) {
    return (
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`Single data point: ${data[0]}. Stable.`}
      >
        <circle cx={width / 2} cy={height / 2} r={2} fill={color} />
      </svg>
    );
  }

  const padding = 2;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const points = data.map((v, i) => ({
    x: padding + (i / (data.length - 1)) * (width - padding * 2),
    y: padding + (1 - (v - min) / range) * (height - padding * 2),
  }));

  const pathD = points
    .map((p, i) => {
      if (i === 0) return `M ${p.x} ${p.y}`;
      const prev = points[i - 1];
      const cpx1 = prev.x + (p.x - prev.x) / 3;
      const cpx2 = prev.x + (2 * (p.x - prev.x)) / 3;
      return `C ${cpx1} ${prev.y}, ${cpx2} ${p.y}, ${p.x} ${p.y}`;
    })
    .join(' ');

  const last = points[points.length - 1];
  const direction = getTrendDirection(data);

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={`Trend over ${data.length} points. Current: ${data[data.length - 1]}. ${direction}.`}
    >
      <path d={pathD} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
      {showDot && (
        <circle cx={last.x} cy={last.y} r={2} fill={color} />
      )}
    </svg>
  );
}
