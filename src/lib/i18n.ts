export const languages = ['es', 'en', 'pt'] as const;
export type Lang = (typeof languages)[number];
export const defaultLang: Lang = 'es';

/** BCP-47 / Open Graph / RSS tags per site language. */
export const localeMeta = {
  es: {
    hreflang: 'es-UY',
    og: 'es_UY',
    bcp47: 'es-UY',
    intl: 'es-UY',
    rss: 'es-uy',
  },
  en: {
    hreflang: 'en',
    og: 'en_US',
    bcp47: 'en',
    intl: 'en-GB',
    rss: 'en',
  },
  pt: {
    hreflang: 'pt-BR',
    og: 'pt_BR',
    bcp47: 'pt-BR',
    intl: 'pt-BR',
    rss: 'pt-br',
  },
} as const satisfies Record<
  Lang,
  { hreflang: string; og: string; bcp47: string; intl: string; rss: string }
>;

export const ui = {
  es: {
    siteName: 'CODICE Blog',
    tagline: 'Conocimiento aplicado',
    home: 'Inicio',
    categories: 'Categorías',
    subcategories: 'Subcategorías',
    articles: 'Artículos',
    latest: 'Últimas publicaciones',
    readMore: 'Leer artículo',
    by: 'Por',
    published: 'Publicado',
    updated: 'Actualizado',
    backHome: 'Volver al inicio',
    language: 'Idioma',
    relatedCategory: 'Categoría',
    emptyCategory: 'Todavía no hay artículos en esta categoría.',
    emptyHome: 'Todavía no hay publicaciones.',
    allCategories: 'Explorar por categoría',
    contact: 'Contacto',
    mainSite: 'codice.uy',
    rss: 'RSS',
    minutesRead: 'min de lectura',
  },
  en: {
    siteName: 'CODICE Blog',
    tagline: 'Applied knowledge',
    home: 'Home',
    categories: 'Categories',
    subcategories: 'Subcategories',
    articles: 'Articles',
    latest: 'Latest posts',
    readMore: 'Read article',
    by: 'By',
    published: 'Published',
    updated: 'Updated',
    backHome: 'Back to home',
    language: 'Language',
    relatedCategory: 'Category',
    emptyCategory: 'No articles in this category yet.',
    emptyHome: 'No posts yet.',
    allCategories: 'Browse by category',
    contact: 'Contact',
    mainSite: 'codice.uy',
    rss: 'RSS',
    minutesRead: 'min read',
  },
  pt: {
    siteName: 'CODICE Blog',
    tagline: 'Conhecimento aplicado',
    home: 'Início',
    categories: 'Categorias',
    subcategories: 'Subcategorias',
    articles: 'Artigos',
    latest: 'Últimas publicações',
    readMore: 'Ler artigo',
    by: 'Por',
    published: 'Publicado',
    updated: 'Atualizado',
    backHome: 'Voltar ao início',
    language: 'Idioma',
    relatedCategory: 'Categoria',
    emptyCategory: 'Ainda não há artigos nesta categoria.',
    emptyHome: 'Ainda não há publicações.',
    allCategories: 'Explorar por categoria',
    contact: 'Contato',
    mainSite: 'codice.uy',
    rss: 'RSS',
    minutesRead: 'min de leitura',
  },
} as const;

export type UiKey = keyof (typeof ui)['es'];

export function t(lang: Lang, key: UiKey): string {
  return ui[lang][key] ?? ui[defaultLang][key];
}

export function isLang(value: string): value is Lang {
  return (languages as readonly string[]).includes(value);
}

export function localizedPath(lang: Lang, path = ''): string {
  const clean = path.replace(/^\/+|\/+$/g, '');
  return clean ? `/${lang}/${clean}` : `/${lang}`;
}
