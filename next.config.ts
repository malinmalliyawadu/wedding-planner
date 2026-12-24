import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // pdfkit reads its own font metrics off disk at construction time.
  // Bundling it rewrites those paths and the read fails, so leave it
  // resolving from node_modules.
  serverExternalPackages: ["pdfkit"],
  // The page that connects Claude is one button away from handing over the
  // planner, so no other site may put it in a frame and borrow a click.
  headers: async () => [
    {
      source: "/oauth/authorize",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
  ],
};

export default nextConfig;
