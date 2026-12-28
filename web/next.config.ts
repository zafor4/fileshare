import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function config(phase: string): NextConfig {
  const turbopack = {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  };

  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return {
      turbopack,
      async rewrites() {
        return [
          { source: "/api/:path*", destination: "http://127.0.0.1:8787/api/:path*" },
          { source: "/share/folder/:token", destination: "/share/folder" },
          { source: "/share/item/:token", destination: "/share/item" },
        ];
      },
    };
  }

  return {
    output: "export",
    images: { unoptimized: true },
    turbopack,
  };
}
