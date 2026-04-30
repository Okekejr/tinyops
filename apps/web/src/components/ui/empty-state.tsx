import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void; variant?: 'primary' | 'secondary' };
  secondaryAction?: { label: string; onClick: () => void };
  compact?: boolean;
  className?: string;
}

export function EmptyState({ icon, title, description, action, secondaryAction, compact, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center text-center', compact ? 'py-8' : 'py-16', className)}>
      {icon && (
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-bg-raised mb-4">
          {icon}
        </div>
      )}
      <h3 className="text-body font-semibold text-text-primary mb-1">{title}</h3>
      {description && <p className="text-body-sm text-text-tertiary max-w-sm mb-6">{description}</p>}
      {(action || secondaryAction) && (
        <div className="flex items-center gap-3">
          {action && <Button variant={action.variant ?? 'primary'} size="sm" onClick={action.onClick}>{action.label}</Button>}
          {secondaryAction && <Button variant="ghost" size="sm" onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>}
        </div>
      )}
    </div>
  );
}
