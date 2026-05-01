'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EnforcementBadge } from '@/components/ui/enforcement-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition } from '@/components/ui/motion';
import { ConditionSyntax } from '@/components/policies/condition-syntax';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { PolicyTemplate, PolicyConditionGroup } from '@tinyops/shared';

type Category = 'all' | 'pr-hygiene' | 'cost-control' | 'security';

function categorize(template: PolicyTemplate): Category[] {
  const cats: Category[] = [];
  const checks = template.conditions.conditions.map((c) => c.check);
  if (checks.some((c) => c.startsWith('pr.'))) cats.push('pr-hygiene');
  if (checks.some((c) => c.startsWith('billing.'))) cats.push('cost-control');
  if (checks.some((c) => c.includes('review') || c.includes('labels'))) cats.push('security');
  if (cats.length === 0) cats.push('pr-hygiene');
  return cats;
}

const CATEGORIES = [
  { key: 'all' as Category, label: 'All' },
  { key: 'pr-hygiene' as Category, label: 'PR Hygiene' },
  { key: 'cost-control' as Category, label: 'Cost Control' },
  { key: 'security' as Category, label: 'Security' },
];

export default function TemplateGalleryPage() {
  const [templates, setTemplates] = useState<PolicyTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<Category>('all');

  useEffect(() => {
    apiClient.getPolicyTemplates()
      .then((data) => { setTemplates(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const filtered = category === 'all'
    ? templates
    : templates.filter((t) => categorize(t).includes(category));

  return (
    <PageTransition>
      <div className="w-full">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/policies">
            <button className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
              <ArrowLeft className="h-4 w-4 text-content-tertiary" />
            </button>
          </Link>
          <div>
            <h1 className="text-lg font-semibold text-content-primary tracking-tight">Policy Templates</h1>
            <p className="text-xs text-content-tertiary mt-0.5">Start from a proven pattern</p>
          </div>
        </div>

        {/* Category Tabs */}
        <div className="flex gap-1.5 mb-6" role="radiogroup" aria-label="Template category">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              role="radio"
              aria-checked={category === cat.key}
              onClick={() => setCategory(cat.key)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 outline-none',
                category === cat.key
                  ? 'bg-accent/10 text-accent font-medium'
                  : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
              )}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Loading */}
        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[180px] rounded-xl" />
            ))}
          </div>
        )}

        {/* Template Grid */}
        {!loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((template) => (
              <div
                key={template.id}
                className="rounded-xl border border-edge bg-surface-secondary/30 p-5 flex flex-col gap-3 hover:border-edge-secondary transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-medium text-content-primary">{template.name}</h3>
                    <p className="text-2xs text-content-tertiary mt-0.5">{template.description}</p>
                  </div>
                  <EnforcementBadge level="advisory" />
                </div>

                <ConditionSyntax
                  conditions={template.conditions as PolicyConditionGroup}
                  mode="compact"
                  className="opacity-70"
                />

                <div className="flex items-center gap-2 mt-auto">
                  {template.requiredIntegrations.map((int) => (
                    <Badge key={int} variant="default">{int}</Badge>
                  ))}
                </div>

                <Link href={`/policies/new?template=${template.id}`}>
                  <Button variant="secondary" size="sm" className="w-full">
                    Use template
                  </Button>
                </Link>
              </div>
            ))}
          </div>
        )}

        {!loading && filtered.length === 0 && (
          <div className="text-center py-12">
            <p className="text-sm text-content-secondary">No templates in this category</p>
            <p className="text-xs text-content-tertiary mt-1">Try a different category or create a custom policy.</p>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
