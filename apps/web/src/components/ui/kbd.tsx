import { cn } from '@/lib/utils';

interface KbdProps {
  children: React.ReactNode;
  className?: string;
}

export function Kbd({ children, className }: KbdProps) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-[20px] items-center justify-center rounded',
        'border border-edge bg-surface-tertiary px-1.5',
        'text-2xs font-mono font-medium text-content-tertiary',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
