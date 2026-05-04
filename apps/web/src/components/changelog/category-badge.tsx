import { cn, cva, type VariantProps } from '@/lib/utils';
import type { ChangelogCategory } from '@/lib/changelog-types';

const categoryBadgeVariants = cva(
  'inline-flex items-center text-2xs font-medium px-2 py-0.5 rounded-md',
  {
    variants: {
      category: {
        feature: 'bg-accent/10 text-accent',
        improvement: 'bg-blue-500/10 text-blue-400',
        fix: 'bg-content-tertiary/10 text-content-tertiary',
        integration: 'bg-purple-500/10 text-purple-400',
        security: 'bg-amber-500/10 text-amber-400',
      },
    },
  }
);

const labels: Record<ChangelogCategory, string> = {
  feature: 'Feature',
  improvement: 'Improvement',
  fix: 'Fix',
  integration: 'Integration',
  security: 'Security',
};

interface CategoryBadgeProps extends VariantProps<typeof categoryBadgeVariants> {
  category: ChangelogCategory;
  className?: string;
}

export function CategoryBadge({ category, className }: CategoryBadgeProps) {
  return (
    <span className={cn(categoryBadgeVariants({ category }), className)}>
      {labels[category]}
    </span>
  );
}
