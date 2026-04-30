import { cn } from '@/lib/utils';

interface LogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'hero';
  className?: string;
}

const config = {
  xs: { text: 'text-xs', gap: 'tracking-tight', diamond: 'h-[3px] w-[3px]', o: 12, oStroke: 1.2, bolt: 0.8 },
  sm: { text: 'text-sm', gap: 'tracking-tight', diamond: 'h-1 w-1', o: 14, oStroke: 1.4, bolt: 0.85 },
  md: { text: 'text-base', gap: 'tracking-tight', diamond: 'h-1 w-1', o: 16, oStroke: 1.5, bolt: 0.9 },
  lg: { text: 'text-lg', gap: 'tracking-tight', diamond: 'h-1.5 w-1.5', o: 20, oStroke: 1.8, bolt: 0.95 },
  hero: { text: 'text-2xl', gap: 'tracking-tight', diamond: 'h-1.5 w-1.5', o: 26, oStroke: 2, bolt: 1 },
};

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
      className="inline-block align-middle"
      aria-hidden="true"
    >
      <polygon
        points={points}
        fill="none"
        stroke="rgb(var(--emerald-4))"
        strokeWidth={stroke}
        strokeLinejoin="round"
      />
      <path
        d={`M${half + 1} ${half * 0.38}L${half - 1.5} ${half + 0.5}H${half + 0.5}L${half - 1} ${half * 1.62}L${half + 1.5} ${half - 0.5}H${half - 0.5}Z`}
        fill="rgb(var(--emerald-4))"
      />
    </svg>
  );
}

export function Logo({ size = 'sm', className }: LogoProps) {
  const c = config[size];

  return (
    <span className={cn('inline-flex items-baseline font-bold', c.text, c.gap, className)} aria-label="TinyOps">
      {/* T */}
      <span className="text-content-primary">T</span>
      {/* i — with diamond dot */}
      <span className="relative text-content-primary">
        <span className="invisible">i</span>
        <span className="absolute inset-0 flex flex-col items-center">
          <span className={cn(c.diamond, 'bg-accent rotate-45 rounded-[1px] mt-[1px]')} />
          <span className="text-content-primary leading-none" style={{ marginTop: '-1px' }}>ı</span>
        </span>
      </span>
      {/* ny */}
      <span className="text-content-primary">ny</span>
      {/* O — hex bolt */}
      <span className="relative" style={{ margin: '0 0.5px' }}>
        <HexBolt size={c.o} stroke={c.oStroke} />
      </span>
      {/* ps */}
      <span className="text-accent">ps</span>
    </span>
  );
}

export function LogoMark({ size = 'sm', className }: { size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string }) {
  const sizes = { xs: 16, sm: 20, md: 24, lg: 32 };
  const s = sizes[size];
  const half = s / 2;
  const r = half * 0.85;
  const stroke = s * 0.09;
  const points = Array.from({ length: 6 }, (_, i) => {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    return `${half + r * Math.cos(angle)},${half + r * Math.sin(angle)}`;
  }).join(' ');

  return (
    <svg viewBox={`0 0 ${s} ${s}`} width={s} height={s} className={cn('inline-block', className)} aria-hidden="true">
      <polygon
        points={points}
        fill="none"
        stroke="rgb(var(--emerald-4))"
        strokeWidth={stroke}
        strokeLinejoin="round"
      />
      <path
        d={`M${half + 1} ${half * 0.38}L${half - 1.5} ${half + 0.5}H${half + 0.5}L${half - 1} ${half * 1.62}L${half + 1.5} ${half - 0.5}H${half - 0.5}Z`}
        fill="rgb(var(--emerald-4))"
      />
    </svg>
  );
}
