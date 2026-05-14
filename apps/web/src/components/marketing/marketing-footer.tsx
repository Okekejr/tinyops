import Link from 'next/link';
import { Github, ArrowUpRight } from 'lucide-react';
import { Logo } from '@/components/brand/logo';

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

interface FooterLink {
  label: string;
  href: string;
  external?: boolean;
}

const footerLinks: Record<string, FooterLink[]> = {
  Product: [
    { label: 'Features', href: '/#features' },
    { label: 'How It Works', href: '/#how-it-works' },
    { label: 'Pricing', href: '/pricing' },
    { label: 'Changelog', href: '/changelog' },
  ],
  Developers: [
    { label: 'Documentation', href: 'https://docs.tinyops.cc', external: true },
    { label: 'API Reference', href: 'https://docs.tinyops.cc/api', external: true },
    { label: 'Rule Templates', href: 'https://docs.tinyops.cc/templates', external: true },
  ],
  Company: [
    { label: 'About', href: '/' },
    { label: 'Terms of Service', href: '/terms' },
    { label: 'Privacy Policy', href: '/privacy' },
  ],
};

export function MarketingFooter() {
  return (
    <footer className="relative border-t border-edge/20">
      {/* Gradient bar accent */}
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent" />

      <div className="max-w-6xl mx-auto px-6 py-16 md:py-20">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-8 md:gap-6 mb-14">
          {/* Logo + description */}
          <div className="col-span-2 sm:col-span-3 md:col-span-2">
            <Logo size="sm" className="mb-4" />
            <p className="text-xs text-content-tertiary max-w-[240px] leading-relaxed">
              Policy enforcement and automation for engineering teams.
            </p>
          </div>

          {/* Link columns */}
          {Object.entries(footerLinks).map(([title, links]) => (
            <div key={title}>
              <h4 className="text-xs font-semibold text-content-primary mb-4 tracking-wide">
                {title}
              </h4>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.label}>
                    {link.external ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
                      >
                        {link.label}
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <Link
                        href={link.href}
                        className="inline-block text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
                      >
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/15">
          <div className="flex items-center gap-5 text-2xs text-content-tertiary">
            <span>&copy; {new Date().getFullYear()} TinyOps</span>
            <div className="flex items-center gap-1.5">
              <span className="flex h-1.5 w-1.5 rounded-full bg-accent" />
              <span>All systems operational</span>
            </div>
          </div>
          <nav aria-label="Social links" className="flex items-center gap-2">
            <a
              href="https://github.com/Okekejr/tinyops"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center h-9 w-9 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
            >
              <Github className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">GitHub</span>
            </a>
            <a
              href="https://x.com/dylanokeks"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center h-9 w-9 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
            >
              <XIcon className="h-4 w-4" />
              <span className="sr-only">X (Twitter)</span>
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
