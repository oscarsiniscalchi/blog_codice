import {
  getPublishedPosts,
  parsePostId,
} from '../../lib/content';
import { isLang, localeMeta, localizedPath, t, languages } from '../../lib/i18n';

export function getStaticPaths() {
  return languages.map((lang) => ({ params: { lang } }));
}

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export async function GET({ params, site }) {
  const langParam = params.lang;
  if (!langParam || !isLang(langParam) || !site) {
    return new Response('Not found', { status: 404 });
  }

  const lang = langParam;
  const posts = await getPublishedPosts(lang);
  const base = site.href.replace(/\/$/, '');

  const items = posts
    .map((post) => {
      const { slug } = parsePostId(post.id);
      const link = `${base}${localizedPath(lang, slug)}`;
      return `
    <item>
      <title>${escapeXml(post.data.title)}</title>
      <link>${link}</link>
      <guid>${link}</guid>
      <pubDate>${post.data.date.toUTCString()}</pubDate>
      <description>${escapeXml(post.data.description ?? post.data.title)}</description>
      ${post.data.author ? `<dc:creator>${escapeXml(post.data.author)}</dc:creator>` : ''}
    </item>`;
    })
    .join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(t(lang, 'siteName'))}</title>
    <link>${base}${localizedPath(lang)}</link>
    <atom:link href="${base}/${lang}/rss.xml" rel="self" type="application/rss+xml" />
    <description>${escapeXml(t(lang, 'tagline'))}</description>
    <language>${localeMeta[lang].rss}</language>
    ${items}
  </channel>
</rss>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
}
