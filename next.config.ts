import type { NextConfig } from "next";

const hosted = !!process.env.APP_ENV && process.env.APP_ENV !== "local";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Browser error tracking uses the same Sentry project as the server: one setting (SENTRY_DSN) turns on both.
  env: { NEXT_PUBLIC_SENTRY_DSN: process.env.SENTRY_DSN ?? "", NEXT_PUBLIC_APP_ENV: process.env.APP_ENV ?? "local" },
  // Self-contained server bundle for Docker images (ignored by Vercel).
  output: "standalone",
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
  // Server-side design rendering (lib/design/server-render.ts): the native canvas library stays out of
  // the bundle, and its fonts (in public/, normally served by the CDN only) ship with the functions.
  // Server-made videos (lib/design/server-video.ts) use ffmpeg-static's binary, which only the scheduler needs.
  serverExternalPackages: ["@napi-rs/canvas", "ffmpeg-static"],
  outputFileTracingIncludes: { "/**": ["./public/fonts/**/*"], "/api/jobs/run": ["./node_modules/ffmpeg-static/ffmpeg*"] },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(hosted ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
        ],
      },
    ];
  },
};

export default nextConfig;
