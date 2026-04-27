'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { AuditDiffView } from './audit-diff-view';
import { cn } from '@/lib/utils';
import type { AuditEvent } from '@tinyops/shared';

type DotColor = 'success' | 'accent' | 'danger' | 'warning';

function getActionDotColor(action: string): DotColor {
  if (action.includes('created') || action.includes('approved') || action.includes('activated') || action.includes('connected')) return 'success';
  if (action.includes('deleted') || action.includes('denied') || action.includes('deactivated') || action.includes('disconnected') || action.includes('removed')) return 'danger';
  if (action.includes('requested') || action.includes('pending')) return 'warning';
  return 'accent';
}

const dotColorClass: Record<DotColor, string> = {
  success: 'bg-success',
  accent: 'bg-accent',
  danger: 'bg-danger',
  warning: 'bg-warning',
};

function formatRelativeTime(value: string | Date): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(value).toLocaleDateString();
}

interface AuditEventRowProps {
  event: AuditEvent;
}

export function AuditEventRow({ event }: AuditEventRowProps) {
  const [expanded, setExpanded] = useState(false);
  const dotColor = getActionDotColor(event.action);
  const hasMetadata = event.metadata && Object.keys(event.metadata).length > 0;

  return (
    <div className="border-b border-edge last:border-0">
      <button
        onClick={() => hasMetadata && setExpanded(!expanded)}
        className={cn(
          'flex w-full items-center gap-3 px-5 py-3 text-left transition-colors duration-150',
          hasMetadata ? 'hover:bg-surface-secondary/30 cursor-pointer' : 'cursor-default',
        )}
        aria-expanded={hasMetadata ? expanded : undefined}
        aria-controls={hasMetadata ? `details-${event.id}` : undefined}
      >
        <div className={cn('h-2 w-2 rounded-full shrink-0', dotColorClass[dotColor])} />
        <Avatar name={event.actorName} email={event.actorEmail} size="xs" />
        <span className="text-xs font-medium text-content-primary truncate shrink-0">
          {event.actorName ?? event.actorEmail?.split('@')[0] ?? 'Unknown'}
        </span>
        <span className="text-xs text-content-tertiary font-mono truncate">
          {event.action}
        </span>
        {event.resourceName && (
          <span className="text-xs text-content-secondary truncate">
            {event.resourceName}
          </span>
        )}
        <span className="text-2xs text-content-tertiary ml-auto shrink-0">
          {event.createdAt ? formatRelativeTime(event.createdAt) : ''}
        </span>
        {hasMetadata && (
          <ChevronRight
            className={cn(
              'h-3.5 w-3.5 text-content-tertiary shrink-0 transition-transform duration-200',
              expanded && 'rotate-90',
            )}
          />
        )}
      </button>

      <AnimatePresence>
        {expanded && hasMetadata && (
          <motion.div
            id={`details-${event.id}`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-5 pb-4 pl-14">
              <AuditDiffView metadata={event.metadata!} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
