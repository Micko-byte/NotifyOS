import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["@node-rs/argon2", "@prisma/client", "qrcode", "mammoth", "unpdf"],
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
        { key: "Permissions-Policy", value: "camera=(), geolocation=()" },
        ...(process.env.NODE_ENV === "production" && process.env.AUTH_URL?.startsWith("https:")
          ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
      ],
    }, {
      // Set here because headers in this file replace any a route sets. Later entries win, so this must come last.
      // Sandboxed, so an uploaded file can never run in this site's origin.
      source: "/api/v1/documents/:id/download",
      headers: [{ key: "Content-Security-Policy", value: "sandbox; default-src 'none'; frame-ancestors 'none'" }],
    }];
  },
};

export default nextConfig;
