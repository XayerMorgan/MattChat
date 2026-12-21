import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.MATTCHAT_STANDALONE === "1" ? { output: "standalone" } : {}),
};

export default nextConfig;
