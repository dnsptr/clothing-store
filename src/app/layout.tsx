import type { Metadata } from "next";
import { Cormorant_Garamond, Inter } from "next/font/google";
import { CartProvider } from "@/context/CartContext";
import { CatalogProvider } from "@/context/CatalogContext";
import CartErrorToast from "@/components/CartErrorToast";
import MenuDrawer from "@/components/MenuDrawer";
import RouteScrollReset from "@/components/RouteScrollReset";
import Metrica from "@/components/Metrica";
import "./globals.css";

const cormorant = Cormorant_Garamond({
  variable: "--font-cormorant",
  subsets: ["latin", "cyrillic"],
  weight: ["300", "400", "500", "600", "700"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "cyrillic"],
});

// Absolute base for canonical links and OG/Twitter image URLs. Required once
// per-product metadata exists: without it Next resolves them against
// http://localhost:3000 and warns at build time. Overridable per environment;
// note that the GitHub Pages demo therefore points its canonical at the real
// store rather than competing with it in search results.
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.mariomikke.shop";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Mario Mikke | Premium Clothing Store",
  description: "Minimalist and elegant online clothing store by Mario Mikke",
  applicationName: "Mario Mikke",
  openGraph: {
    title: "Mario Mikke | Premium Clothing Store",
    description: "Minimalist and elegant online clothing store by Mario Mikke",
    siteName: "Mario Mikke",
    locale: "ru_RU",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Mario Mikke | Premium Clothing Store",
    description: "Minimalist and elegant online clothing store by Mario Mikke",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru" className={`${cormorant.variable} ${inter.variable}`}>
      <body>
        <CatalogProvider>
          <CartProvider>
            <RouteScrollReset />
            {children}
            <MenuDrawer />
            <div className="storefront-notices">
              <CartErrorToast />
              <Metrica />
            </div>
          </CartProvider>
        </CatalogProvider>
      </body>
    </html>
  );
}
