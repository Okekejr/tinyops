'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface NavLink {
  href: string;
  label: string;
}

const DEFAULT_NAV_LINKS: NavLink[] = [
  { href: '/#features', label: 'Features' },
  { href: '/#how-it-works', label: 'How It Works' },
  { href: '/#pricing', label: 'Pricing' },
  { href: '/changelog', label: 'Changelog' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];

interface MarketingNavProps {
  links?: NavLink[];
}

export function MarketingNav({ links = DEFAULT_NAV_LINKS }: MarketingNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const menuRef = useRef<HTMLElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (!mobileMenuOpen) return;
    document.body.style.overflow = 'hidden';
    const closeBtn = menuRef.current?.querySelector<HTMLButtonElement>('[aria-label="Close menu"]');
    closeBtn?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMobileMenuOpen(false); return; }
      if (e.key === 'Tab' && menuRef.current) {
        const focusable = menuRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])');
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', handler);
    return () => { document.body.style.overflow = ''; window.removeEventListener('keydown', handler); hamburgerRef.current?.focus(); };
  }, [mobileMenuOpen]);

  useEffect(() => {
    const handler = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handler, { passive: true });
    return () => window.removeEventListener('scroll', handler);
  }, []);

  const isActive = (href: string) => {
    if (href.startsWith('#') || href.startsWith('/#')) return false;
    if (href.startsWith('http')) return false;
    return pathname === href;
  };

  return (
    <>
      <nav className="fixed top-0 inset-x-0 z-50 pt-3 px-4 md:px-6">
        <div className={cn(
          'max-w-4xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl border backdrop-blur-md transition-all duration-300',
          scrolled ? 'border-edge/60 bg-surface-primary/70 shadow-lg shadow-black/10' : 'border-edge/20 bg-surface-primary/30'
        )}>
          <Link href="/"><Logo size="sm" /></Link>
          <div className="hidden md:flex items-center gap-1">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  'px-3 py-1.5 rounded-md text-sm transition-all',
                  isActive(link.href)
                    ? 'text-content-primary bg-surface-secondary/50'
                    : 'text-content-tertiary hover:text-content-primary hover:bg-surface-secondary/50'
                )}
              >
                {link.label}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Link href="/login" className="hidden md:block text-sm text-content-secondary hover:text-content-primary transition-colors">Log In</Link>
            <Link href="/signup" className="hidden md:block">
              <Button size="sm" className="shadow-sm shadow-accent/10">Get Started</Button>
            </Link>
            <button ref={hamburgerRef} onClick={() => setMobileMenuOpen(true)} className="md:hidden flex h-9 w-9 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors" aria-label="Open navigation menu" aria-expanded={mobileMenuOpen}>
              <Menu className="h-4 w-4 text-content-primary" />
            </button>
          </div>
        </div>
      </nav>

      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 bg-surface-primary/60 backdrop-blur-sm z-50 md:hidden" onClick={() => setMobileMenuOpen(false)} aria-hidden="true" />
            <motion.nav ref={menuRef} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }} className="fixed top-0 right-0 bottom-0 w-72 bg-surface-primary border-l border-edge z-50 p-6 flex flex-col md:hidden" aria-label="Mobile navigation">
              <div className="flex items-center justify-between mb-8">
                <Logo size="xs" />
                <button onClick={() => setMobileMenuOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-tertiary" aria-label="Close menu"><X className="h-4 w-4" /></button>
              </div>
              <div className="flex flex-col gap-1 flex-1">
                {links.map(link => (
                  <Link key={link.href} href={link.href} onClick={() => setMobileMenuOpen(false)} className="flex items-center h-12 px-3 rounded-lg text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors">{link.label}</Link>
                ))}
              </div>
              <div className="flex flex-col gap-3 pt-6 border-t border-edge">
                <Link href="/login"><Button variant="ghost" className="w-full">Log In</Button></Link>
                <Link href="/signup"><Button className="w-full">Get Started</Button></Link>
              </div>
            </motion.nav>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
