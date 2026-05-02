'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function LegalNav() {
  const pathname = usePathname();

  const links = [
    { href: '/privacy', label: 'Privacy Policy' },
    { href: '/terms', label: 'Terms of Service' },
  ];

  return (
    <nav aria-label="Legal page navigation" className="legal-nav border-t border-line-subtle">
      <div className="flex items-center justify-center gap-4 py-6 text-body-sm text-text-tertiary">
        {links.map((link, i) => (
          <span key={link.href} className="flex items-center gap-4">
            {i > 0 && <span className="text-line-subtle">|</span>}
            {pathname === link.href ? (
              <span className="text-text-secondary">{link.label}</span>
            ) : (
              <Link href={link.href} className="hover:text-text-secondary transition-colors duration-[var(--duration-micro)]">
                {link.label}
              </Link>
            )}
          </span>
        ))}
        <span className="text-line-subtle">|</span>
        <a href="mailto:hello@tinyops.cc" className="hover:text-text-secondary transition-colors duration-[var(--duration-micro)]">
          hello@tinyops.cc
        </a>
      </div>
    </nav>
  );
}
