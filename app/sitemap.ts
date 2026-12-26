import type { MetadataRoute } from 'next';

// Sitemap público estático — rotas indexáveis sem sessão.
// Páginas de sessão/admin/ferramentas ficam fora (robots.txt também bloqueia admin/debug/api).
export default function sitemap(): MetadataRoute.Sitemap {
  const base = 'https://xlibertine.com';
  const now = new Date();
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: 'daily', priority: 1 },
    { url: `${base}/annonces`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/decouvrir`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/evenements`, lastModified: now, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${base}/regles`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/groupes`, lastModified: now, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${base}/conditions-generales`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/politique-confidentialite`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
