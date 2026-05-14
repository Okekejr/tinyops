interface TextGradientProps {
  children: React.ReactNode;
  className?: string;
  from?: string;
  to?: string;
}

export function TextGradient({
  children,
  className,
  from = 'rgb(var(--emerald-4))',
  to = 'rgb(var(--emerald-7))',
}: TextGradientProps) {
  return (
    <span
      className={className}
      style={{
        backgroundImage: `linear-gradient(90deg, ${from}, ${to}, ${from})`,
        backgroundSize: '200% 100%',
        backgroundClip: 'text',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
        color: 'transparent',
        animation: 'gradient-shift 4s ease infinite',
      }}
    >
      {children}
    </span>
  );
}
