'use client';

interface InfraConfidenceGaugeProps {
  score: number;
  size?: number;
}

export function InfraConfidenceGauge({ score, size = 32 }: InfraConfidenceGaugeProps) {
  const radius = (size - 6) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = (score / 100) * circumference;
  const strokeWidth = Math.max(3, size / 10);

  const color = score >= 80 ? '#10b981' : score >= 50 ? '#f59e0b' : '#ef4444';
  const glowColor = score >= 80 ? 'drop-shadow(0 0 4px rgba(16,185,129,0.4))' : score >= 50 ? 'drop-shadow(0 0 4px rgba(245,158,11,0.4))' : 'drop-shadow(0 0 4px rgba(239,68,68,0.4))';

  return (
    <div
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size }}
      aria-label={`Infrastructure confidence: ${score}%`}
      role="meter"
      aria-valuenow={score}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg width={size} height={size} style={{ filter: glowColor }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-surface-tertiary"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={circumference - progress}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className="transition-all duration-500"
        />
      </svg>
      {size >= 40 && (
        <span
          className="absolute text-content-primary font-medium"
          style={{ fontSize: size / 4 }}
        >
          {score}
        </span>
      )}
    </div>
  );
}
