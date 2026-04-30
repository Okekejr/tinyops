import { cn } from '@/lib/utils';
import { forwardRef, type HTMLAttributes, type ThHTMLAttributes, type TdHTMLAttributes } from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';

interface TableRootProps extends HTMLAttributes<HTMLDivElement> {
  'aria-label'?: string;
  'aria-labelledby'?: string;
  compact?: boolean;
}

const TableRoot = forwardRef<HTMLDivElement, TableRootProps>(
  ({ className, compact, children, ...props }, ref) => (
    <div ref={ref} className={cn('overflow-x-auto', className)} {...props}>
      <table className={cn('w-full text-body-sm', compact && '[&_td]:py-2 [&_th]:py-2')} role="grid">
        {children}
      </table>
    </div>
  )
);
TableRoot.displayName = 'Table';

const TableHeader = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <thead ref={ref} className={cn('sticky top-0 bg-bg-surface z-[var(--z-sticky)]', className)} {...props} />
  )
);
TableHeader.displayName = 'TableHeader';

interface TableHeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  sortable?: boolean;
  sortDirection?: 'asc' | 'desc' | null;
  onSort?: () => void;
}

const TableHeaderCell = forwardRef<HTMLTableCellElement, TableHeaderCellProps>(
  ({ className, sortable, sortDirection, onSort, children, ...props }, ref) => (
    <th
      ref={ref}
      aria-sort={sortDirection === 'asc' ? 'ascending' : sortDirection === 'desc' ? 'descending' : undefined}
      className={cn(
        'text-left px-4 py-3 text-caption font-medium text-text-tertiary uppercase tracking-wide border-b border-line-subtle',
        sortable && 'cursor-pointer select-none hover:text-text-secondary',
        className,
      )}
      onClick={sortable ? onSort : undefined}
      {...props}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        {sortable && sortDirection === 'asc' && <ChevronUp className="h-3 w-3" />}
        {sortable && sortDirection === 'desc' && <ChevronDown className="h-3 w-3" />}
      </span>
    </th>
  )
);
TableHeaderCell.displayName = 'TableHeaderCell';

const TableBody = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tbody ref={ref} className={cn('[&_tr:last-child]:border-0', className)} {...props} />
  )
);
TableBody.displayName = 'TableBody';

const TableRow = forwardRef<HTMLTableRowElement, HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr ref={ref} className={cn('border-b border-line-subtle hover:bg-interactive-hover transition-colors', className)} {...props} />
  )
);
TableRow.displayName = 'TableRow';

const TableCell = forwardRef<HTMLTableCellElement, TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <td ref={ref} className={cn('px-4 py-3 text-text-default', className)} {...props} />
  )
);
TableCell.displayName = 'TableCell';

function TableEmpty({ colSpan, children }: { colSpan: number; children: React.ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan}>{children}</td>
    </tr>
  );
}

export const Table = {
  Root: TableRoot,
  Header: TableHeader,
  HeaderCell: TableHeaderCell,
  Body: TableBody,
  Row: TableRow,
  Cell: TableCell,
  Empty: TableEmpty,
};
