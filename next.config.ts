import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright, the mailer and IMAP client are server-only and must not be bundled.
  serverExternalPackages: ["playwright", "playwright-core", "nodemailer", "imapflow", "postgres"],
  // CV uploads go through a server action; default limit is 1 MB, CVs are capped at 5 MB.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
};

export default nextConfig;
