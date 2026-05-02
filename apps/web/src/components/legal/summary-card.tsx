import type { LucideIcon } from 'lucide-react';

interface SummaryCardProps {
  icon: LucideIcon;
  title: string;
  items: string[];
  disclaimer: string;
  className?: string;
}

export function SummaryCard({ icon: Icon, title, items, disclaimer, className }: SummaryCardProps) {
  return (
    <div className={className}>
      <div className="bg-gradient-to-r from-accent/20 via-accent/40 to-accent/20 h-[1px]" />
      <div className="bg-bg-surface rounded-b-lg p-6 shadow-card">
        <div className="flex items-center gap-2 mb-3">
          <Icon className="w-5 h-5 text-accent flex-shrink-0" />
          <span className="text-body font-medium text-text-primary">{title}</span>
        </div>
        <ul className="list-disc pl-5 space-y-1.5">
          {items.map((item) => (
            <li key={item} className="text-body-sm text-text-secondary">{item}</li>
          ))}
        </ul>
        <p className="text-caption text-text-tertiary italic mt-4">{disclaimer}</p>
      </div>
    </div>
  );
}
