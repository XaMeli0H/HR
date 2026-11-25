import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // AGENTS.md is generated from the owner's knowledge base; `next dev` must not append to it.
  agentRules: false,
};

export default withNextIntl(nextConfig);
