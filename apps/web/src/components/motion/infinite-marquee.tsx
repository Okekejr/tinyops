'use client';

interface InfiniteMarqueeProps {
  children: React.ReactNode;
  speed?: number;
  direction?: 'left' | 'right';
  pauseOnHover?: boolean;
  className?: string;
}

export function InfiniteMarquee({
  children,
  speed = 30,
  direction = 'left',
  pauseOnHover = true,
  className,
}: InfiniteMarqueeProps) {
  const animationDirection = direction === 'left' ? 'normal' : 'reverse';

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @keyframes marquee-scroll {
              from { transform: translateX(0); }
              to { transform: translateX(-50%); }
            }
          `,
        }}
      />
      <div
        className={`overflow-hidden ${className ?? ''}`}
        aria-label="Scrolling content"
      >
        <div
          className={`flex w-max ${pauseOnHover ? 'hover:[animation-play-state:paused]' : ''}`}
          style={{
            animation: `marquee-scroll ${speed}s linear infinite`,
            animationDirection,
          }}
          data-reduced-motion="reduce"
        >
          <div className="flex shrink-0">{children}</div>
          <div className="flex shrink-0" aria-hidden="true">
            {children}
          </div>
        </div>
      </div>
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media (prefers-reduced-motion: reduce) {
              [data-reduced-motion="reduce"] {
                animation-play-state: paused !important;
              }
            }
          `,
        }}
      />
    </>
  );
}
