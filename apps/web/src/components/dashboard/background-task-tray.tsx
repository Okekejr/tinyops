'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface BackgroundTask {
  id: string;
  label: string;
  status: 'running' | 'stalled' | 'failed' | 'completed';
  progress?: { current: number; total: number };
  failureReason?: string;
  onRetry?: () => void;
  retryCount?: number;
}

const MAX_TASK_RETRIES = 3;

interface BackgroundTaskTrayProps {
  tasks: BackgroundTask[];
  onDismiss?: (taskId: string) => void;
}

export function BackgroundTaskTray({ tasks, onDismiss }: BackgroundTaskTrayProps) {
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeTasks = tasks.filter((t) => t.status !== 'completed');
  const hasActive = activeTasks.length > 0;

  useEffect(() => {
    if (!expanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [expanded]);

  useEffect(() => {
    if (expanded) panelRef.current?.focus();
  }, [expanded]);

  if (tasks.length === 0) return null;

  return (
    <div className="fixed bottom-16 right-4 sm:bottom-4 z-40 max-w-[calc(100vw-2rem)]">
      <AnimatePresence mode="sync">
        {expanded ? (
          <motion.div
            ref={panelRef}
            key="expanded"
            role="region"
            aria-label="Background tasks"
            tabIndex={-1}
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95 }}
            transition={{ duration: 0.2, ease: [0.22, 1.2, 0.36, 1] }}
            className="w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-secondary shadow-lg shadow-black/20 overflow-hidden outline-none"
          >
            <div className="flex items-center justify-between border-b border-edge/50 px-4 py-2.5">
              <span className="text-xs font-medium text-content-secondary">Background Tasks</span>
              <button
                onClick={() => { setExpanded(false); triggerRef.current?.focus(); }}
                aria-label="Collapse background tasks"
                className="text-content-tertiary hover:text-content-primary rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto p-3 space-y-3" aria-live="polite">
              {tasks.map((task) => (
                <TaskItem key={task.id} task={task} onDismiss={onDismiss} />
              ))}
            </div>
          </motion.div>
        ) : (
          <motion.button
            ref={triggerRef}
            key="collapsed"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
            onClick={() => setExpanded(true)}
            aria-label={hasActive ? `${activeTasks.length} background tasks in progress` : 'Background tasks'}
            aria-expanded={expanded}
            className={`relative flex h-9 w-9 items-center justify-center rounded-full border shadow-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
              hasActive
                ? 'border-accent/30 bg-accent/10 text-accent shadow-accent/10'
                : 'border-edge bg-surface-secondary text-content-tertiary'
            }`}
          >
            <Activity className="h-4 w-4" />
            {hasActive && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-2xs font-bold text-white">
                {activeTasks.length > 9 ? '9+' : activeTasks.length}
              </span>
            )}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

function TaskItem({ task, onDismiss }: { task: BackgroundTask; onDismiss?: (id: string) => void }) {
  const statusIcon = {
    running: <Activity className="h-3.5 w-3.5 text-accent animate-pulse" />,
    stalled: <AlertCircle className="h-3.5 w-3.5 text-warning" />,
    failed: <AlertCircle className="h-3.5 w-3.5 text-danger" />,
    completed: <CheckCircle2 className="h-3.5 w-3.5 text-success" />,
  }[task.status];

  const progress = task.progress && task.progress.total > 0
    ? Math.round((task.progress.current / task.progress.total) * 100)
    : null;

  return (
    <motion.div
      layout
      initial={{ opacity: 0 }}
      animate={{ opacity: task.status === 'completed' ? 0.5 : 1 }}
      className="space-y-1.5"
    >
      <div className="flex items-center gap-2">
        {statusIcon}
        <span className="flex-1 text-xs text-content-primary truncate">{task.label}</span>
        {task.status === 'completed' && onDismiss && (
          <button
            onClick={() => onDismiss(task.id)}
            aria-label={`Dismiss ${task.label}`}
            className="text-content-tertiary hover:text-content-primary rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
      {progress !== null && task.status === 'running' && (
        <div className="h-1 w-full rounded-full bg-edge/30 overflow-hidden">
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-accent to-accent-hover"
            initial={{ width: 0 }}
            animate={{ width: `${progress}%` }}
            transition={{ duration: 0.5, ease: 'linear' }}
          />
        </div>
      )}
      {task.progress && task.status === 'running' && (
        <p className="text-2xs text-content-tertiary">
          {task.progress.current} of {task.progress.total}
        </p>
      )}
      {task.status === 'stalled' && (
        <p className="text-2xs text-warning">Taking longer than expected</p>
      )}
      {task.status === 'failed' && (
        <div className="flex flex-col gap-1 mt-1 sm:flex-row sm:items-center sm:gap-2">
          <p className="text-2xs text-danger flex-1 truncate">
            {task.failureReason ?? 'Operation failed'}
          </p>
          {task.onRetry && (task.retryCount ?? 0) < MAX_TASK_RETRIES && (
            <button
              onClick={() => task.onRetry?.()}
              className="text-2xs text-accent hover:text-accent/80 font-medium shrink-0 py-1 px-2 -mx-1"
            >
              Retry
            </button>
          )}
          {(task.retryCount ?? 0) >= MAX_TASK_RETRIES && (
            <span className="text-2xs text-content-tertiary">Max retries reached</span>
          )}
        </div>
      )}
    </motion.div>
  );
}
