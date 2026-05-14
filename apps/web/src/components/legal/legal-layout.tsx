'use client';

import { useState } from 'react';
import { Calendar, ChevronDown, List, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ReadingProgress } from './reading-progress';
import { LegalSidebar } from './legal-sidebar';
import { BackToTop } from './back-to-top';

interface LegalLayoutProps {
  title: string;
  lastUpdated: string;
  effectiveDate: string;
  sections: { id: string; title: string; subsections?: { id: string; title: string }[] }[];
  activeSection: string;
  summaryItems: string[];
  summaryIcon: React.ReactNode;
  crossLink: { href: string; label: string };
  children: React.ReactNode;
}

export function LegalLayout({
  title,
  lastUpdated,
  effectiveDate,
  sections,
  activeSection,
  summaryItems,
  summaryIcon,
  crossLink,
  children,
}: LegalLayoutProps) {
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [tabletPanelOpen, setTabletPanelOpen] = useState(false);

  function scrollTo(id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth' });
    setMobileTocOpen(false);
    setTabletPanelOpen(false);
  }

  return (
    <>
      <ReadingProgress />

      <div className="legal-layout pt-28 pb-24 px-4 sm:px-6 lg:px-8">
        <div className="max-w-5xl mx-auto">
          {/* Page header */}
          <div className="mb-8 lg:pl-[calc(240px+2rem)]">
            <h1 className="text-title md:text-heading font-bold text-text-primary tracking-tight">
              {title}
            </h1>
            <div className="flex items-center gap-1.5 mt-2 text-caption text-text-tertiary">
              <Calendar className="w-3.5 h-3.5" />
              <span>Last updated: {lastUpdated}</span>
              <span>·</span>
              <span>Effective: {effectiveDate}</span>
            </div>
          </div>

          {/* Mobile inline TOC (below lg) */}
          <div className="lg:hidden mb-6">
            <button
              onClick={() => setMobileTocOpen(!mobileTocOpen)}
              className="w-full flex items-center justify-between bg-bg-surface rounded-lg p-4 text-body-sm text-text-secondary focus-visible:shadow-ring"
            >
              <span className="font-medium">Table of Contents</span>
              <ChevronDown className={cn('w-4 h-4 transition-transform duration-300', mobileTocOpen && 'rotate-180')} />
            </button>
            <div
              className="grid transition-[grid-template-rows] duration-300 ease-in-out"
              style={{ gridTemplateRows: mobileTocOpen ? '1fr' : '0fr' }}
            >
              <div className="overflow-hidden">
                <ol className="bg-bg-surface rounded-b-lg px-4 pb-4 space-y-1">
                  {sections.map((s, i) => (
                    <li key={s.id}>
                      <button
                        onClick={() => scrollTo(s.id)}
                        className={cn(
                          'w-full text-left py-1.5 text-body-sm transition-colors duration-[var(--duration-micro)] rounded-sm',
                          activeSection === s.id ? 'text-accent font-medium' : 'text-text-tertiary hover:text-text-secondary',
                        )}
                      >
                        <span className="font-mono text-caption text-accent/60 mr-1.5">{i + 1}.</span>
                        {s.title}
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>

          {/* Two-column layout */}
          <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] lg:gap-8">
            <LegalSidebar
              sections={sections}
              activeSection={activeSection}
              summaryItems={summaryItems}
              summaryIcon={summaryIcon}
              crossLink={crossLink}
            />
            <div className="legal-content max-w-full lg:max-w-[680px]">
              <article id="content">
                {children}
              </article>
            </div>
          </div>
        </div>
      </div>

      {/* Tablet floating TOC button (md-lg) */}
      <div className="hidden md:block lg:hidden">
        <button
          onClick={() => setTabletPanelOpen(true)}
          className="fixed bottom-6 right-6 z-[var(--z-sticky)] flex items-center gap-2 bg-bg-raised/90 backdrop-blur-sm shadow-card rounded-full px-4 py-2.5 text-body-sm text-text-secondary hover:text-text-primary transition-colors duration-[var(--duration-micro)] focus-visible:shadow-ring"
        >
          <List className="w-4 h-4" />
          Contents
        </button>

        {tabletPanelOpen && (
          <>
            <div
              className="fixed inset-0 bg-bg-overlay/50 z-[var(--z-dialog-backdrop)]"
              onClick={() => setTabletPanelOpen(false)}
            />
            <div className="fixed bottom-0 left-0 right-0 bg-bg-elevated rounded-t-xl p-6 shadow-lg z-[var(--z-dialog)]">
              <div className="flex items-center justify-between mb-4">
                <span className="text-body font-medium text-text-primary">Contents</span>
                <button
                  onClick={() => setTabletPanelOpen(false)}
                  aria-label="Close table of contents"
                  className="p-1 rounded-sm text-text-tertiary hover:text-text-secondary focus-visible:shadow-ring"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <button
                onClick={() => {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                  setTabletPanelOpen(false);
                }}
                className="w-full text-left py-2 text-body-sm text-accent hover:underline mb-2"
              >
                ↑ Back to top
              </button>
              <ol className="space-y-1 max-h-[60vh] overflow-y-auto">
                {sections.map((s, i) => (
                  <li key={s.id}>
                    <button
                      onClick={() => scrollTo(s.id)}
                      className={cn(
                        'w-full text-left py-2 text-body-sm transition-colors rounded-sm',
                        activeSection === s.id ? 'text-accent font-medium' : 'text-text-tertiary hover:text-text-secondary',
                      )}
                    >
                      <span className="font-mono text-caption text-accent/60 mr-1.5">{i + 1}.</span>
                      {s.title}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </>
        )}
      </div>

      <BackToTop />
    </>
  );
}
