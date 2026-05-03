'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, Minus, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PLANS, FEATURES } from '@/lib/pricing-data';

function FeatureValue({ value, isPro }: { value: string | boolean; isPro: boolean }) {
  return (
    <div className={cn('px-4 py-3 border-b border-l border-edge text-center', isPro && 'bg-accent/[0.02]')}>
      {value === true ? (
        <Check className="h-4 w-4 text-accent mx-auto" />
      ) : value === false ? (
        <Minus className="h-4 w-4 text-content-tertiary/30 mx-auto" />
      ) : (
        <span className="text-sm text-content-secondary">{value}</span>
      )}
    </div>
  );
}

function FeatureGroup({ category, items }: { category: string; items: ReadonlyArray<{ name: string; values: readonly (string | boolean)[] }> }) {
  const [expanded, setExpanded] = useState(true);

  return (
    <div>
      <button
        onClick={() => setExpanded(!expanded)}
        className="grid grid-cols-[1fr_repeat(4,120px)] gap-0 w-full min-w-[640px] text-left"
      >
        <div className="px-4 py-2.5 bg-surface-secondary/50 border-b border-edge col-span-5 flex items-center gap-2">
          <ChevronDown className={cn('h-3 w-3 text-content-tertiary transition-transform', !expanded && '-rotate-90')} />
          <span className="text-2xs font-semibold text-content-tertiary uppercase tracking-wider">{category}</span>
        </div>
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {items.map((item) => (
              <div key={item.name} className="grid grid-cols-[1fr_repeat(4,120px)] gap-0 min-w-[640px]">
                <div className="px-4 py-3 border-b border-edge">
                  <span className="text-sm text-content-secondary">{item.name}</span>
                </div>
                {item.values.map((val, i) => (
                  <FeatureValue key={i} value={val} isPro={i === 1} />
                ))}
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function FeatureMatrix() {
  return (
    <section className="py-16 px-6">
      <div className="max-w-5xl mx-auto">
        <h2 className="text-lg font-semibold text-content-primary mb-2 text-center">Compare features</h2>
        <p className="text-sm text-content-tertiary text-center mb-8">
          Every plan includes the visual rule builder, YAML editor, and all integrations.
        </p>

        <div className="rounded-xl border border-edge overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="sticky top-0 z-10 bg-surface-primary/90 backdrop-blur-sm grid grid-cols-[1fr_repeat(4,120px)] gap-0">
              <div className="p-4 border-b border-edge" />
              {PLANS.map((p) => (
                <div key={p.id} className={cn(
                  'p-4 border-b border-l border-edge text-center',
                  p.id === 'pro' && 'bg-accent/[0.02]',
                )}>
                  <span className="text-sm font-medium text-content-primary">{p.name}</span>
                </div>
              ))}
            </div>

            {FEATURES.map((group) => (
              <FeatureGroup key={group.category} category={group.category} items={group.items} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
