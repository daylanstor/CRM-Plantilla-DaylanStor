import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // El middleware (sesión) corta los envíos a 10 MB por defecto: los videos de campañas pesan hasta 200 MB.
  experimental: { middlewareClientMaxBodySize: "220mb" },
  // Las fotos de productos las descarga WhatsApp: cabeceras de caché para que se sirvan rápido.
  async headers() {
    const cache = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];
    return [{ source: "/products/:path*", headers: cache }, { source: "/brand/:path*", headers: cache }];
  },
};

export default nextConfig;
