import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./brand.css";
import "./sidebar.css";
import "./mobile.css";
import "./probar-ia/simulator.css";
import "./themes.css";
import "./cristal.css";
import "./assistant.css";
import ThemeLayer, { THEME_BOOT } from "@/components/ThemeLayer";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: `${BRAND.name} | CRM`,
  description: "Bandeja comercial y agente de IA para WhatsApp.",
  // Se instala como app en el celular (Agregar a pantalla principal / Instalar app).
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND.product, statusBarStyle: "black-translucent" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#0f1b2d" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es" suppressHydrationWarning><head>
    <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600;12..96,700;12..96,800&display=swap" />
  </head><body>{children}<ThemeLayer /></body></html>;
}
