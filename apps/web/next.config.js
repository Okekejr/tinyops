const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@tinyops/shared', '@tinyops/db'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      { protocol: 'https', hostname: '*.r2.cloudflarestorage.com' },
      { protocol: 'https', hostname: '*.r2.dev' },
    ],
  },
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      'recharts',
      'cron-parser',
      'framer-motion',
    ],
  },
  async redirects() {
    return [
      {
        source: '/docs',
        destination: 'https://docs.tinyops.cc',
        permanent: true,
      },
      {
        source: '/docs/:path*',
        destination: 'https://docs.tinyops.cc/:path*',
        permanent: true,
      },
    ];
  },
};

module.exports = withBundleAnalyzer(nextConfig);
