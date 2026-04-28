'use client';

import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X, GitPullRequest, DollarSign, FileWarning, CalendarDays, RotateCcw, Megaphone } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ruleTemplates, templateCategories } from '@/lib/rule-templates';
import type { RuleTemplate } from '@/lib/rule-templates';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const iconMap: Record<string, LucideIcon> = {
  GitPullRequest,
  DollarSign,
  FileWarning,
  CalendarDays,
  RotateCcw,
  Megaphone,
};

const categoryColors: Record<string, string> = {
  'pr-hygiene': 'text-accent',
  'cost-alerts': 'text-warning',
  'deployment-safety': 'text-danger',
  'notifications': 'text-purple-300',
};

interface TemplatePickerProps {
  onSelect: (template: RuleTemplate) => void;
  onDismiss: () => void;
}

export function TemplatePicker({ onSelect, onDismiss }: TemplatePickerProps) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
      transition={{ duration: 0.2 }}
      className="rounded-xl border border-edge bg-surface-secondary/30 p-5 mb-6"
    >
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-medium text-content-primary">Start from a template</h3>
        <button
          onClick={onDismiss}
          className="flex h-6 w-6 items-center justify-center rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary transition-colors"
          aria-label="Dismiss templates"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {ruleTemplates.map((template) => {
          const Icon = iconMap[template.icon] ?? GitPullRequest;
          const catLabel = templateCategories.find((c) => c.id === template.category)?.label ?? template.category;

          return (
            <button
              key={template.id}
              onClick={() => onSelect(template)}
              className={cn(
                'flex flex-col items-start gap-2 rounded-xl border border-edge p-4 text-left transition-all duration-200',
                'hover:border-edge-secondary hover:bg-surface-secondary/50',
              )}
            >
              <div className="flex items-center gap-2 w-full">
                <Icon className={cn('h-4 w-4 shrink-0', categoryColors[template.category] ?? 'text-content-tertiary')} />
                <span className="text-xs font-medium text-content-primary truncate">{template.name}</span>
              </div>
              <p className="text-2xs text-content-tertiary line-clamp-2 leading-relaxed">{template.description}</p>
              <Badge variant="default">{catLabel}</Badge>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}
