'use client';

import Image from 'next/image';
import { cn } from '@/lib/utils';

interface MacbookFrameProps {
  src?: string;
  alt?: string;
  children?: React.ReactNode;
  className?: string;
}

export function MacbookFrame({ src, alt = 'Dashboard screenshot', children, className }: MacbookFrameProps) {
  return (
    <div className={cn('relative w-full', className)}>
      {/* MacBook frame image */}
      <Image
        src="/images/macbook-frame.png"
        alt=""
        width={1450}
        height={938}
        className="relative z-10 w-full h-auto pointer-events-none select-none"
        priority
        draggable={false}
      />

      {/* Content positioned inside the screen area */}
      <div
        className="absolute z-0 overflow-hidden rounded-[2px] md:rounded-[4px]"
        style={{
          top: '16.42%',
          left: '21.03%',
          width: '57.72%',
          height: '60.55%',
        }}
      >
        {src ? (
          <Image
            src={src}
            alt={alt}
            fill
            className="object-cover object-top"
            priority
          />
        ) : children ? (
          children
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0f0f0f]">
            <span className="text-[10px] font-mono text-white/10 uppercase tracking-widest">
              dashboard-screenshot.png
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
