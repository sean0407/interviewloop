import type { MetadataRoute } from "next";
import { indexable, PUBLIC_PAGES, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  if (!indexable()) return [];
  return PUBLIC_PAGES.map((p) => ({ url: `${siteUrl()}${p.path === "/" ? "" : p.path}`, lastModified: p.updated }));
}
