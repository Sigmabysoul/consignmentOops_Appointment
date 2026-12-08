import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: [
    "@prisma/client",
    "bcryptjs",
  ],
  experimental: {
    // With a middleware, Next keeps only the first 10 MB of a request body (default), so a 10-15 MB
    // shipping label / document upload arrived cut off and failed to parse. Uploads allow 15 MB
    // (MAX_DOCUMENT_BYTES) plus multipart overhead.
    middlewareClientMaxBodySize: "20mb",
  },
};

export default nextConfig;
