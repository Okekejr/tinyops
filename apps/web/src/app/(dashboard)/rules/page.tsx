'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import {
  Plus,
  Clock,
  Webhook,
  RefreshCw,
  MoreHorizontal,
  Play,
  Pencil,
  Trash2,
  Search,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';

const triggerIcons = {
  schedule: Clock,
  webhook: Webhook,
  poll: RefreshCw,
};

const triggerColors = {
  schedule: 'accent' as const,
  webhook: 'warning' as const,
  poll: 'default' as const,
};

const statusColors = {
  success: 'success' as const,
  failure: 'danger' as const,
  skipped: 'default' as const,
  timeout: 'warning' as const,
  running: 'accent' as const,
};

interface RuleRow {
  id: string;
  name: string;
  triggerType: string;
  enabled: boolean;
  lastStatus: string | null;
  lastRunAt: string | null;
  runCount: number;
}

function formatTimeAgo(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const diff = Date.now() - new Date(dateStr).getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function EmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="flex flex-col items-center justify-center py-24"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mb-6">
        <Zap className="h-7 w-7 text-accent" />
      </div>
      <h2 className="text-lg font-semibold text-content-primary mb-2">No rules yet</h2>
      <p className="text-sm text-content-tertiary mb-8 max-w-sm text-center leading-relaxed">
        Rules connect your dev stack with simple trigger → condition → action logic.
        Create your first rule to get started.
      </p>
      <Link href="/rules/new">
        <Button size="lg">
          <Plus className="h-4 w-4" />
          Create your first rule
        </Button>
      </Link>
    </motion.div>
  );
}

export default function RulesPage() {
  const [search, setSearch] = useState('');
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient.getRules()
      .then((res) => {
        const mapped = (res.data ?? []).map((r) => ({
          id: r.id,
          name: r.name,
          triggerType: (r as unknown as { triggerType: string }).triggerType,
          enabled: r.enabled,
          lastStatus: (r as unknown as { lastStatus: string | null }).lastStatus ?? null,
          lastRunAt: (r as unknown as { lastRunAt: string | null }).lastRunAt ?? null,
          runCount: (r as unknown as { runCount: number }).runCount ?? 0,
        }));
        setRules(mapped);
      })
      .catch(() => setRules([]))
      .finally(() => setLoading(false));
  }, []);

  const showEmpty = !loading && rules.length === 0;

  const filtered = rules.filter((r) =>
    r.name.toLowerCase().includes(search.toLowerCase()),
  );

  if (showEmpty) return <PageTransition><EmptyState /></PageTransition>;

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Your rules</h2>
          <p className="text-sm text-content-tertiary mt-1">{rules.length} rules configured</p>
        </div>
        <Link href="/rules/new">
          <Button>
            <Plus className="h-3.5 w-3.5" />
            New Rule
          </Button>
        </Link>
      </div>

      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
        <input
          type="text"
          placeholder="Search rules..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-9 pl-10 pr-4 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
        />
      </div>

      <div className="rounded-xl border border-edge overflow-hidden">
        <div className="grid grid-cols-[1fr_100px_80px_100px_80px_40px] gap-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50">
          <span>Name</span>
          <span>Trigger</span>
          <span>Status</span>
          <span>Last run</span>
          <span>Runs</span>
          <span />
        </div>

        <StaggerList>
          {filtered.map((rule) => {
            const TriggerIcon = triggerIcons[rule.triggerType as keyof typeof triggerIcons];
            return (
              <StaggerItem key={rule.id}>
                <Link
                  href={`/rules/${rule.id}`}
                  className={cn(
                    'grid grid-cols-[1fr_100px_80px_100px_80px_40px] gap-4 items-center px-5 py-3.5 border-b border-edge last:border-0',
                    'hover:bg-surface-secondary/50 transition-colors duration-150 group',
                    !rule.enabled && 'opacity-50',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      'h-2 w-2 rounded-full',
                      rule.enabled ? 'bg-accent' : 'bg-content-tertiary',
                    )} />
                    <span className="text-sm font-medium text-content-primary group-hover:text-accent transition-colors">
                      {rule.name}
                    </span>
                  </div>

                  <Badge variant={triggerColors[rule.triggerType as keyof typeof triggerColors]}>
                    <TriggerIcon className="h-3 w-3 mr-1" />
                    {rule.triggerType}
                  </Badge>

                  <Badge variant={statusColors[rule.lastStatus as keyof typeof statusColors]}>
                    {rule.lastStatus}
                  </Badge>

                  <span className="text-xs text-content-tertiary">{formatTimeAgo(rule.lastRunAt)}</span>
                  <span className="text-xs text-content-tertiary font-mono">{rule.runCount}</span>

                  <button
                    onClick={(e) => { e.preventDefault(); }}
                    className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors"
                  >
                    <MoreHorizontal className="h-4 w-4 text-content-tertiary" />
                  </button>
                </Link>
              </StaggerItem>
            );
          })}
        </StaggerList>
      </div>
    </PageTransition>
  );
}
