/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@tinyops/shared', '@tinyops/db'],
};

module.exports = nextConfig;
