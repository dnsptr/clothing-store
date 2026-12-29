import { searchDocument } from "@/lib/search-catalog";

export const dynamic = "force-dynamic";
export function GET() { return searchDocument("sitemap"); }
