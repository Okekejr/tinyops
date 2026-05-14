interface LogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'hero';
  className?: string;
}

const config = {
  xs: { text: '0.75rem', diamond: 3, o: 12, oStroke: 1.2 },
  sm: { text: '0.875rem', diamond: 4, o: 14, oStroke: 1.4 },
  md: { text: '1rem', diamond: 4, o: 16, oStroke: 1.5 },
  lg: { text: '1.125rem', diamond: 6, o: 20, oStroke: 1.8 },
  hero: { text: '1.5rem', diamond: 6, o: 26, oStroke: 2 },
};

const white = 'rgb(var(--gray-12))';
const emerald = 'rgb(var(--emerald-4))';

function HexBolt({ size, stroke }: { size: number; stroke: number }) {
  const half = size / 2;
  const r = half * 0.85;
  const points = Array.from({ length: 6 }, (_, i) => {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    return `${half + r * Math.cos(angle)},${half + r * Math.sin(angle)}`;
  }).join(' ');

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      height={size}
      style={{ display: 'inline-block', verticalAlign: 'middle' }}
      aria-hidden="true"
    >
      <polygon
        points={points}
        fill="none"
        stroke={emerald}
        strokeWidth={stroke}
        strokeLinejoin="round"
      />
      <path
        d={`M${half + 1} ${half * 0.38}L${half - 1.5} ${half + 0.5}H${half + 0.5}L${half - 1} ${half * 1.62}L${half + 1.5} ${half - 0.5}H${half - 0.5}Z`}
        fill={emerald}
      />
    </svg>
  );
}

export function Logo({ size = 'sm', className }: LogoProps) {
  const c = config[size];

  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'baseline',
        fontWeight: 700,
        fontSize: c.text,
        letterSpacing: '-0.025em',
      }}
      aria-label="TinyOps"
    >
      <span style={{ color: white }}>T</span>
      <span style={{ position: 'relative', color: white }}>
        <span style={{ visibility: 'hidden' }}>i</span>
        <span
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          <span
            style={{
              width: c.diamond,
              height: c.diamond,
              background: emerald,
              transform: 'rotate(45deg)',
              borderRadius: 1,
              marginTop: 1,
            }}
          />
          <span style={{ color: white, lineHeight: 1, marginTop: -1 }}>ı</span>
        </span>
      </span>
      <span style={{ color: white }}>ny</span>
      <span style={{ position: 'relative', margin: '0 0.5px' }}>
        <HexBolt size={c.o} stroke={c.oStroke} />
      </span>
      <span style={{ color: emerald }}>ps</span>
    </span>
  );
}
