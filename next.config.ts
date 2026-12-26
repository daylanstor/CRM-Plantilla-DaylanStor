import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // El middleware (sesión) corta los envíos a 10 MB por defecto: videos de Meta hasta 200 MB y de TikTok hasta 500 MB.
  experimental: { middlewareClientMaxBodySize: "520mb" },
  // Las fotos de productos las descarga WhatsApp: cabeceras de caché para que se sirvan rápido.
  async headers() {
    const cache = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];
    return [{ source: "/products/:path*", headers: cache }, { source: "/brand/:path*", headers: cache }];
  },
};

export default nextConfig;
