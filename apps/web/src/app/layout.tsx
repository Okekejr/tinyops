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
  title: 'TinyOps — Enforcement + intelligence layer for your dev stack',
  description: 'Policies as code. AI-powered rule suggestions. TinyOps enforces standards, catches cost spikes, and blocks risky deploys before they hit production.',
  metadataBase: new URL('https://tinyops.cc'),
  openGraph: {
    title: 'TinyOps — Enforcement + intelligence layer for your dev stack',
    description: 'Policies as code. AI-powered rule suggestions. TinyOps enforces standards, catches cost spikes, and blocks risky deploys before they hit production.',
    siteName: 'TinyOps',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TinyOps — Enforcement + intelligence layer for your dev stack',
    description: 'Policies as code. AI-powered rule suggestions. TinyOps enforces standards, catches cost spikes, and blocks risky deploys.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="font-sans">
        <noscript>
          <style>{`[style*="opacity"] { opacity: 1 !important; } .how-it-works-notifications .notification-row { opacity: 1; transform: none; }`}</style>
        </noscript>
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
