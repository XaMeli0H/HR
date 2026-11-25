import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // AGENTS.md is generated from the owner's knowledge base; `next dev` must not append to it.
  agentRules: false,
  // The funnel board is gone (stages are tracked on each candidate); old bookmarks land on the list.
  async redirects() {
    return [{ source: '/funnel', destination: '/candidates', permanent: false }];
  },
};

export default withNextIntl(nextConfig);
