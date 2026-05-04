import Link from 'next/link';
import { Github } from 'lucide-react';
import { Logo } from '@/components/brand/logo';

const footerLinks = {
  Product: [
    { label: 'Features', href: '/#features' },
    { label: 'Pricing', href: '/#pricing' },
    { label: 'How It Works', href: '/#how-it-works' },
    { label: 'Changelog', href: '/changelog' },
    { label: 'Documentation', href: 'https://docs.tinyops.cc' },
  ],
  Company: [
    { label: 'Terms', href: '/terms' },
    { label: 'Privacy', href: '/privacy' },
  ],
};

export function MarketingFooter() {
  return (
    <footer className="border-t border-edge/30 py-16 px-6">
      <div className="max-w-6xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
          <div className="md:col-span-2">
            <Logo size="sm" className="mb-4" />
            <p className="text-xs text-content-tertiary max-w-xs leading-relaxed">
              Policy enforcement and automation for engineering teams. Define trigger &rarr; condition &rarr; action rules across your dev stack.
            </p>
          </div>
          {Object.entries(footerLinks).map(([title, links]) => (
            <div key={title}>
              <h4 className="text-xs font-semibold text-content-primary mb-3">{title}</h4>
              <ul className="space-y-2">
                {links.map((link) => (
                  <li key={link.label}>
                    <Link href={link.href} className="text-xs text-content-tertiary hover:text-content-secondary transition-colors">{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/30">
          <div className="flex items-center gap-4 text-2xs text-content-tertiary">
            <div className="flex items-center gap-1.5">
              <span className="flex h-2 w-2 rounded-full bg-accent" />
              <span>Operational</span>
            </div>
            <span>&copy; 2026 TinyOps</span>
          </div>
          <a href="https://github.com/Okekejr/tinyops" target="_blank" rel="noopener noreferrer" className="text-content-tertiary hover:text-content-secondary transition-colors">
            <Github className="h-4 w-4" />
            <span className="sr-only">GitHub</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
