'use client';

import Link from 'next/link';
import { SessionProvider } from 'next-auth/react';
import { motion } from 'framer-motion';
import { Logo } from '@/components/brand/logo';

function AuthLayoutInner({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center px-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
        className="w-full max-w-sm"
      >
        <div className="flex flex-col items-center mb-8">
          <Link href="/" className="mb-2">
            <Logo size="md" />
          </Link>
          <p className="text-2xs text-content-tertiary">Policy enforcement for engineering teams</p>
        </div>
        {children}
      </motion.div>
    </div>
  );
}

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <AuthLayoutInner>{children}</AuthLayoutInner>
    </SessionProvider>
  );
}
