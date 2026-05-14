'use client';

import { useRef, useCallback, type KeyboardEvent, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface Tab {
  id: string;
  label: ReactNode;
}

type TabVariant = 'pills' | 'underline' | 'segment';

interface TabsProps {
  tabs: Tab[];
  activeTab: string;
  onTabChange: (tabId: string) => void;
  variant?: TabVariant;
  size?: 'sm' | 'md';
  ariaLabel?: string;
  layoutId?: string;
  children: ReactNode;
}

const listStyles: Record<TabVariant, string> = {
  pills: 'gap-1 rounded-lg bg-surface-secondary/50 border border-edge p-1 w-fit',
  underline: 'gap-0 border-b border-edge',
  segment: 'gap-0 rounded-lg bg-surface-secondary/50 border border-edge p-0.5 w-fit',
};

const tabBase: Record<TabVariant, string> = {
  pills: 'rounded-md px-4 py-1.5',
  underline: 'px-4 py-2 -mb-px border-b-2 border-transparent',
  segment: 'rounded-md px-4 py-1.5',
};

const activeStyles: Record<TabVariant, string> = {
  pills: 'text-content-primary',
  underline: 'text-content-primary border-accent',
  segment: 'text-content-primary',
};

const inactiveStyles: Record<TabVariant, string> = {
  pills: 'text-content-tertiary hover:text-content-secondary',
  underline: 'text-content-tertiary hover:text-content-secondary',
  segment: 'text-content-tertiary hover:text-content-secondary',
};

export function Tabs({
  tabs,
  activeTab,
  onTabChange,
  variant = 'pills',
  size = 'md',
  ariaLabel = 'Sections',
  layoutId = 'tab-indicator',
  children,
}: TabsProps) {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIndex = tabs.findIndex((t) => t.id === activeTab);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      let newIndex = activeIndex;
      if (e.key === 'ArrowRight') newIndex = (activeIndex + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') newIndex = (activeIndex - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') newIndex = 0;
      else if (e.key === 'End') newIndex = tabs.length - 1;
      else return;

      e.preventDefault();
      onTabChange(tabs[newIndex].id);
      tabRefs.current[newIndex]?.focus();
    },
    [activeIndex, tabs, onTabChange],
  );

  const showIndicator = variant === 'pills' || variant === 'segment';

  return (
    <div>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={cn('flex items-center mb-6', listStyles[variant])}
        onKeyDown={handleKeyDown}
      >
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            ref={(el) => { tabRefs.current[i] = el; }}
            role="tab"
            id={`tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`tabpanel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => onTabChange(tab.id)}
            className={cn(
              'relative font-medium transition-colors duration-150',
              size === 'sm' ? 'text-2xs' : 'text-xs',
              tabBase[variant],
              activeTab === tab.id ? activeStyles[variant] : inactiveStyles[variant],
            )}
          >
            {showIndicator && activeTab === tab.id && (
              <motion.div
                layoutId={layoutId}
                className="absolute inset-0 rounded-md bg-surface-primary border border-edge shadow-sm"
                transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
              />
            )}
            <span className="relative z-10">{tab.label}</span>
          </button>
        ))}
      </div>

      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`tabpanel-${tab.id}`}
          aria-labelledby={`tab-${tab.id}`}
          hidden={activeTab !== tab.id}
        >
          {activeTab === tab.id && children}
        </div>
      ))}
    </div>
  );
}

export function TabPanel({ id, activeTab, children }: { id: string; activeTab: string; children: ReactNode }) {
  if (activeTab !== id) return null;
  return (
    <div role="tabpanel" id={`tabpanel-${id}`} aria-labelledby={`tab-${id}`}>
      {children}
    </div>
  );
}
