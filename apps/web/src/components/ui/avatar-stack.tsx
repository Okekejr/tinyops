import { Avatar } from './avatar';
import { cn } from '@/lib/utils';

interface AvatarStackProps {
  members: { name?: string | null; email?: string | null; avatarUrl?: string | null }[];
  max?: number;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export function AvatarStack({ members, max = 4, size = 'sm', className }: AvatarStackProps) {
  const visible = members.slice(0, max);
  const remaining = members.length - max;

  return (
    <div className={cn('flex -space-x-1.5', className)}>
      {visible.map((m, i) => (
        <Avatar
          key={i}
          name={m.name}
          email={m.email}
          avatarUrl={m.avatarUrl}
          size={size}
          className="ring-2 ring-surface-primary"
        />
      ))}
      {remaining > 0 && (
        <div
          className={cn(
            'inline-flex items-center justify-center rounded-full bg-surface-tertiary text-content-tertiary font-medium ring-2 ring-surface-primary shrink-0',
            size === 'xs' ? 'h-5 w-5 text-2xs' : size === 'sm' ? 'h-6 w-6 text-2xs' : 'h-8 w-8 text-xs',
          )}
        >
          +{remaining}
        </div>
      )}
    </div>
  );
}
