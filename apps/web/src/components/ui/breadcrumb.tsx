import { cn } from '@/lib/utils';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';

interface BreadcrumbItem {
  label: string;
  href?: string;
  icon?: React.ReactNode;
}

interface BreadcrumbProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function Breadcrumb({ items, className }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className={cn('flex items-center gap-1.5 text-body-sm', className)}>
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        return (
          <div key={item.href ?? item.label} className="flex items-center gap-1.5 min-w-0">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-placeholder" />}
            {item.href && !isLast ? (
              <Link href={item.href} title={item.label} className="flex items-center gap-1 truncate max-w-[200px] text-text-secondary hover:text-text-primary transition-colors">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </Link>
            ) : (
              <span title={item.label} aria-current={isLast ? 'page' : undefined} className={cn('flex items-center gap-1 truncate max-w-[200px]', isLast ? 'text-text-primary font-medium' : 'text-text-secondary')}>
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
            )}
          </div>
        );
      })}
    </nav>
  );
}
