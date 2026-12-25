import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Stops `next dev` from adding an AGENTS.md to the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
