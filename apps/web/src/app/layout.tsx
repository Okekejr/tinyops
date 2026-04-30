import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';

export const metadata: Metadata = {
  icons: {
    icon: '/icon.svg',
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
  title: 'TinyOps — Automated guardrails for your dev stack',
  description: 'Define trigger → condition → action rules across your dev stack. Monitor costs, enforce standards, and automate notifications — all in YAML.',
  metadataBase: new URL('https://tinyops.dev'),
  openGraph: {
    title: 'TinyOps — Automated guardrails for your dev stack',
    description: 'Define trigger → condition → action rules across your dev stack. Monitor costs, enforce standards, and automate notifications.',
    siteName: 'TinyOps',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'TinyOps — Automated guardrails for your dev stack',
    description: 'Define trigger → condition → action rules across your dev stack.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="font-sans">
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
