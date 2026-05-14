import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { Layout, Navbar } from 'nextra-theme-docs';
import { Head } from 'nextra/components';
import { getPageMap } from 'nextra/page-map';
import { Logo } from '@/components/logo';
import 'nextra-theme-docs/style.css';
import './globals.css';

export const metadata = {
  title: { default: 'TinyOps Docs', template: '%s - TinyOps Docs' },
  description:
    'Documentation for TinyOps. Enforcement + intelligence layer for your dev stack.',
  metadataBase: new URL('https://docs.tinyops.cc'),
  openGraph: {
    title: 'TinyOps Docs',
    description:
      'Documentation for TinyOps. Enforcement + intelligence layer for your dev stack.',
    url: 'https://docs.tinyops.cc',
    siteName: 'TinyOps Docs',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TinyOps Docs',
    description:
      'Documentation for TinyOps. Enforcement + intelligence layer for your dev stack.',
  },
  robots: { index: true, follow: true },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pageMap = await getPageMap();
  return (
    <html
      lang="en"
      dir="ltr"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <Head faviconGlyph="⚡">
        <meta name="theme-color" content="#08080c" />
      </Head>
      <body>
        <Layout
          navbar={
            <Navbar logo={<Logo size="sm" />}>
              <a
                href="https://tinyops.cc"
                target="_blank"
                rel="noopener noreferrer"
                className="nav-secondary-cta"
              >
                Home
              </a>
              <a
                href="https://tinyops.cc/dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="dashboard-cta"
              >
                Dashboard
              </a>
            </Navbar>
          }
          footer={<></>}
          editLink=""
          feedback={{
            content: 'Question? Give us feedback →',
            labels: 'docs-feedback',
            link: 'mailto:hello@tinyops.cc?subject=Docs%20Feedback&body=Page%3A%20%0A%0AFeedback%3A%20',
          }}
          sidebar={{ defaultMenuCollapseLevel: 2, toggleButton: false }}
          darkMode={false}
          pageMap={pageMap}
        >
          {children}
        </Layout>
      </body>
    </html>
  );
}
