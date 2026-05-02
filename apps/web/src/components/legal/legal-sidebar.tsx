'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';

interface LegalSidebarProps {
  sections: { id: string; title: string; subsections?: { id: string; title: string }[] }[];
  activeSection: string;
  summaryItems: string[];
  summaryIcon: React.ReactNode;
  crossLink: { href: string; label: string };
}

export function LegalSidebar({ sections, activeSection, summaryItems, summaryIcon, crossLink }: LegalSidebarProps) {
  function scrollTo(id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth' });
  }

  return (
    <aside className="legal-sidebar hidden lg:block lg:w-60 lg:sticky lg:top-28 lg:self-start lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto scrollbar-hide">
      <div className="space-y-6">
        {/* Quick Summary */}
        <div className="bg-bg-surface rounded-md p-4 shadow-card">
          <div className="flex items-center gap-2 mb-2">
            {summaryIcon}
            <span className="text-body-sm font-medium text-text-primary">Quick Summary</span>
          </div>
          <ul className="space-y-1.5">
            {summaryItems.map((item) => (
              <li key={item} className="text-caption text-text-tertiary flex items-start gap-1.5">
                <span className="text-accent mt-0.5">·</span>
                {item}
              </li>
            ))}
          </ul>
        </div>

        {/* TOC */}
        <nav aria-label="Table of Contents">
          <ol className="space-y-1">
            {sections.map((section, i) => {
              const isActive = activeSection === section.id;
              const hasActiveSub = section.subsections?.some((s) => activeSection === s.id);
              const expanded = isActive || hasActiveSub;

              return (
                <li key={section.id}>
                  <button
                    onClick={() => scrollTo(section.id)}
                    aria-current={isActive ? 'true' : undefined}
                    className={cn(
                      'relative w-full text-left pl-4 py-1 text-body-sm transition-all duration-[var(--duration-micro)] rounded-sm focus-visible:shadow-ring',
                      isActive
                        ? 'opacity-100 text-accent font-medium'
                        : 'opacity-50 hover:opacity-70 text-text-tertiary',
                    )}
                  >
                    {isActive && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-1 rounded-full bg-accent" />
                    )}
                    <span className="font-mono text-caption text-accent/60 mr-1.5">{i + 1}.</span>
                    {section.title}
                  </button>
                  {expanded && section.subsections && (
                    <ol className="pl-3 mt-0.5 space-y-0.5">
                      {section.subsections.map((sub) => (
                        <li key={sub.id}>
                          <button
                            onClick={() => scrollTo(sub.id)}
                            className={cn(
                              'w-full text-left pl-4 py-0.5 text-caption transition-all duration-[var(--duration-micro)] rounded-sm focus-visible:shadow-ring',
                              activeSection === sub.id
                                ? 'opacity-100 text-accent'
                                : 'opacity-40 hover:opacity-60 text-text-tertiary',
                            )}
                          >
                            {sub.title}
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Cross-link */}
        <Link
          href={crossLink.href}
          className="block p-3 rounded-md bg-bg-surface/50 text-body-sm text-text-tertiary hover:text-text-secondary hover:bg-bg-surface transition-colors duration-[var(--duration-micro)]"
        >
          See also: {crossLink.label} →
        </Link>
      </div>
    </aside>
  );
}
