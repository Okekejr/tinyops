import Image from 'next/image';
import { cn } from '@/lib/utils';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg';

const sizeStyles: Record<AvatarSize, string> = {
  xs: 'h-5 w-5 text-2xs',
  sm: 'h-6 w-6 text-2xs',
  md: 'h-8 w-8 text-xs',
  lg: 'h-10 w-10 text-sm',
};

const sizePx: Record<AvatarSize, number> = {
  xs: 20,
  sm: 24,
  md: 32,
  lg: 40,
};

interface AvatarProps {
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  size?: AvatarSize;
  className?: string;
}

export function Avatar({
  name,
  email,
  avatarUrl,
  size = 'md',
  className,
}: AvatarProps) {
  const displayName = name ?? email?.split('@')[0] ?? '?';
  const initial = displayName.charAt(0).toUpperCase();

  if (avatarUrl) {
    return (
      <Image
        src={avatarUrl}
        alt={displayName}
        width={sizePx[size]}
        height={sizePx[size]}
        className={cn(
          'rounded-full object-cover shrink-0',
          'focus-visible:ring-2 focus-visible:ring-accent/50',
          sizeStyles[size],
          className,
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        'inline-flex items-center justify-center rounded-full bg-accent/20 text-accent font-semibold shrink-0',
        'focus-visible:ring-2 focus-visible:ring-accent/50',
        sizeStyles[size],
        className,
      )}
      title={displayName}
    >
      {initial}
    </div>
  );
}
