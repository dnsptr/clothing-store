import { siteOrigin } from "@/lib/catalog-seo";
import { isMedusaConfigured } from "@/lib/medusa";

export const dynamic = "force-dynamic";
export function GET() {
  const directives = isMedusaConfigured
    ? ["Allow: /", "Disallow: /api/", "Sitemap: " + siteOrigin + "/sitemap.xml"]
    : ["Disallow: /"];
  return new Response(["User-agent: *", ...directives, ""].join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
