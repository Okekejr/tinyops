import Link from 'next/link';
import { Github } from 'lucide-react';
import { Logo } from '@/components/brand/logo';

const footerLinks = {
  Product: [
    { label: 'Pricing', href: '/pricing' },
    { label: 'Changelog', href: '/changelog' },
    { label: 'Documentation', href: 'https://docs.tinyops.cc' },
  ],
  Resources: [
    { label: 'Getting Started', href: 'https://docs.tinyops.cc' },
    { label: 'API Reference', href: 'https://docs.tinyops.cc/api' },
    { label: 'Rule Templates', href: 'https://docs.tinyops.cc/templates' },
  ],
  Company: [
    { label: 'Blog', href: '/blog' },
    { label: 'Terms of Service', href: '/terms' },
    { label: 'Privacy Policy', href: '/privacy' },
  ],
  Connect: [
    { label: 'GitHub', href: 'https://github.com/Okekejr/tinyops' },
    { label: 'X (Twitter)', href: 'https://x.com/tinyopscc' },
    { label: 'Discord', href: '#' },
  ],
};

export function MarketingFooter() {
  return (
    <footer className="relative border-t border-edge/20">
      {/* Gradient bar accent like Multi.app */}
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent" />

      <div className="max-w-6xl mx-auto px-6 py-16 md:py-20">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-8 md:gap-6 mb-14">
          {/* Logo + description - spans 2 cols */}
          <div className="col-span-2">
            <Logo size="sm" className="mb-4" />
            <p className="text-xs text-content-tertiary max-w-[240px] leading-relaxed">
              Policy enforcement and automation for engineering teams.
            </p>
          </div>

          {/* Link columns */}
          {Object.entries(footerLinks).map(([title, links]) => (
            <div key={title}>
              <h4 className="text-xs font-semibold text-content-primary mb-4 tracking-wide">{title}</h4>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/15">
          <div className="flex items-center gap-5 text-2xs text-content-tertiary">
            <span>&copy; 2026 TinyOps</span>
            <div className="flex items-center gap-1.5">
              <span className="flex h-1.5 w-1.5 rounded-full bg-accent" />
              <span>All systems operational</span>
            </div>
          </div>
          <a
            href="https://github.com/Okekejr/tinyops"
            target="_blank"
            rel="noopener noreferrer"
            className="text-content-tertiary hover:text-content-secondary transition-colors"
          >
            <Github className="h-4 w-4" />
            <span className="sr-only">GitHub</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
