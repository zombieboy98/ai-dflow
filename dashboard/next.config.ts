import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  transpilePackages: [
    "@ai-dflow/agents",
    "@ai-dflow/contracts",
    "@ai-dflow/workflow",
  ],
};

export default config;
