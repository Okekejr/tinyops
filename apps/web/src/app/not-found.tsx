import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="min-h-screen bg-surface-primary flex flex-col">
      <header className="pt-8 px-6">
        <div className="max-w-4xl mx-auto">
          <Link href="/">
            <Logo size="md" />
          </Link>
        </div>
      </header>

      <div className="flex-1 flex items-center justify-center px-6">
        <div className="text-center max-w-md">
          <div className="relative mb-8">
            <span className="text-[120px] md:text-[160px] font-bold text-content-primary/[0.04] leading-none select-none">
              404
            </span>
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="h-16 w-16 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center">
                <svg className="h-7 w-7 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                  <path d="M11 8v6" />
                </svg>
              </div>
            </div>
          </div>

          <h1 className="text-2xl md:text-3xl font-bold text-content-primary tracking-tight mb-3">
            Page not found
          </h1>
          <p className="text-sm text-content-tertiary leading-relaxed mb-8">
            The page you&apos;re looking for doesn&apos;t exist or has been moved. Check the URL or head back home.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link href="/">
              <Button variant="primary" size="md">
                <ArrowLeft className="h-4 w-4" />
                Back to home
              </Button>
            </Link>
            <a href="https://docs.tinyops.cc">
              <Button variant="secondary" size="md">
                View docs
              </Button>
            </a>
          </div>
        </div>
      </div>
    </main>
  );
}
