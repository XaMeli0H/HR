import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // AGENTS.md is generated from the owner's knowledge base; `next dev` must not append to it.
  agentRules: false,
  // `next dev` serves its scripts only to localhost; to try it from a phone on the same
  // network list the computer's address, e.g. HR_DEV_ORIGINS=192.168.1.20 (comma-separated).
  allowedDevOrigins: process.env.HR_DEV_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean),
  // Vercel functions refuse a request body over 4.5 MB, so documents are limited to 4 MB
  // there (20 MB elsewhere). Built into the browser code too: the form checks before sending.
  env: { NEXT_PUBLIC_HR_MAX_UPLOAD_MB: process.env.VERCEL && process.env.VERCEL_ENV !== 'development' ? '4' : '20' },
  // The funnel board is gone (stages are tracked on each candidate); old bookmarks land on the list.
  async redirects() {
    return [{ source: '/funnel', destination: '/candidates', permanent: false }];
  },
};

export default withNextIntl(nextConfig);
