import type { MetadataRoute } from 'next';
import { SHELF, getShelfApp } from '@/lib/shell/shelf';

/** Every app, and the older addresses folded into them. */
const LENS_SLUGS = SHELF.flatMap((app) => (app.inside ? [] : [app.id, ...app.folds]));

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://concord-os.org';

  const staticPages: MetadataRoute.Sitemap = [
    { url: baseUrl, lastModified: new Date(), changeFrequency: 'weekly', priority: 1 },
    { url: `${baseUrl}/about`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/register`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/login`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/legal/terms`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/legal/privacy`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/legal/dmca`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.3 },
  ];

  const lensPages: MetadataRoute.Sitemap = LENS_SLUGS.map((slug) => ({
    url: `${baseUrl}/lenses/${slug}`,
    lastModified: new Date(),
    changeFrequency: 'daily' as const,
    priority: getShelfApp(slug) ? 0.7 : 0.4,
  }));

  return [...staticPages, ...lensPages];
}
