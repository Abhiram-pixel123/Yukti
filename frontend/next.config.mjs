/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  /**
   * Same-origin API proxy: the Next.js server forwards /api/backend/* to the
   * real backend, so the browser never makes cross-origin requests and
   * HttpOnly cookies are always scoped to the frontend domain.
   *
   * BACKEND_URL is a server-side-only env var (no NEXT_PUBLIC_ prefix).
   * Set it in Railway → frontend service environment variables.
   * For local dev, add `BACKEND_URL=http://localhost:8000` to frontend/.env.local.
   */
  async rewrites() {
    const backendUrl =
      process.env.BACKEND_URL || "http://localhost:8000";
    return [
      {
        source: "/api/backend/:path*",
        destination: `${backendUrl}/:path*`,
      },
    ];
  },
};

export default nextConfig;