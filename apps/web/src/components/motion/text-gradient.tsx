'use client';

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
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @keyframes gradient-shift {
              0%, 100% { background-position: 0% 50%; }
              50% { background-position: 100% 50%; }
            }
          `,
        }}
      />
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
    </>
  );
}
