import { getCollection, type CollectionEntry } from 'astro:content';
import fs from 'node:fs';
import path from 'node:path';
import { defaultLang, isLang, languages, localeMeta, type Lang } from './i18n';

const CONTENTS_ROOT = path.resolve(process.cwd(), 'contents');

const LANG_SUFFIX = /_([a-z]{2})$/i;

export type PostEntry = CollectionEntry<'posts'>;

export type ParsedPostId = {
  slug: string;
  lang: Lang;
  categoryPath: string;
  id: string;
};

export type CategoryMeta = {
  path: string;
  slug: string;
  title: Record<Lang, string>;
  description: Record<Lang, string>;
  children: string[];
};

export type CategoryNode = CategoryMeta & {
  articles: PostEntry[];
  childCategories: CategoryNode[];
};

function humanize(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function parsePostId(id: string): ParsedPostId {
  const normalized = id.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const filename = parts.at(-1) ?? normalized;
  const match = filename.match(LANG_SUFFIX);
  const langCode = match?.[1]?.toLowerCase() ?? defaultLang;
  const lang = isLang(langCode) ? langCode : defaultLang;
  const slug = filename.replace(LANG_SUFFIX, '');
  const categoryPath = parts.slice(0, -1).join('/');

  return { slug, lang, categoryPath, id: normalized };
}

function readCategoryMetaFile(dir: string): Partial<CategoryMeta> | null {
  const metaPath = path.join(dir, '_category.json');
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<CategoryMeta>;
  } catch {
    return null;
  }
}

function listCategoryDirs(relative = ''): string[] {
  const absolute = relative ? path.join(CONTENTS_ROOT, relative) : CONTENTS_ROOT;
  if (!fs.existsSync(absolute)) return [];

  const entries = fs.readdirSync(absolute, { withFileTypes: true });
  const result: string[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.')) continue;
    const childRel = relative ? `${relative}/${entry.name}` : entry.name;
    result.push(childRel.replace(/\\/g, '/'));
    result.push(...listCategoryDirs(childRel));
  }

  return result;
}

export function getCategoryMeta(categoryPath: string): CategoryMeta {
  const absolute = categoryPath
    ? path.join(CONTENTS_ROOT, categoryPath)
    : CONTENTS_ROOT;
  const slug = categoryPath.split('/').filter(Boolean).at(-1) ?? '';
  const fileMeta = categoryPath ? readCategoryMetaFile(absolute) : null;
  const children = listCategoryDirs(categoryPath)
    .filter((p) => {
      if (!categoryPath) return !p.includes('/');
      const prefix = `${categoryPath}/`;
      if (!p.startsWith(prefix)) return false;
      const rest = p.slice(prefix.length);
      return rest.length > 0 && !rest.includes('/');
    })
    .sort();

  const fallback = humanize(slug || 'blog');

  const title = {} as Record<Lang, string>;
  const description = {} as Record<Lang, string>;
  for (const lang of languages) {
    title[lang] = fileMeta?.title?.[lang] ?? fallback;
    description[lang] = fileMeta?.description?.[lang] ?? '';
  }

  return {
    path: categoryPath,
    slug,
    title,
    description,
    children,
  };
}

export function getAllCategoryPaths(): string[] {
  return listCategoryDirs().sort();
}

export function categoryExists(categoryPath: string): boolean {
  if (!categoryPath) return true;
  const absolute = path.join(CONTENTS_ROOT, categoryPath);
  return fs.existsSync(absolute) && fs.statSync(absolute).isDirectory();
}

export async function getPublishedPosts(lang?: Lang): Promise<PostEntry[]> {
  const posts = await getCollection('posts', ({ data, id }) => {
    if (data.draft) return false;
    if (!lang) return true;
    return parsePostId(id).lang === lang;
  });

  return posts.sort(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf(),
  );
}

export async function getPostBySlug(
  slug: string,
  lang: Lang,
): Promise<PostEntry | undefined> {
  const posts = await getPublishedPosts(lang);
  return posts.find((post) => parsePostId(post.id).slug === slug);
}

export async function getPostTranslations(
  slug: string,
): Promise<Partial<Record<Lang, PostEntry>>> {
  const posts = await getPublishedPosts();
  const map: Partial<Record<Lang, PostEntry>> = {};
  for (const post of posts) {
    const parsed = parsePostId(post.id);
    if (parsed.slug === slug) map[parsed.lang] = post;
  }
  return map;
}

export async function getPostsInCategory(
  categoryPath: string,
  lang: Lang,
  { recursive = false } = {},
): Promise<PostEntry[]> {
  const posts = await getPublishedPosts(lang);
  return posts.filter((post) => {
    const { categoryPath: postCategory } = parsePostId(post.id);
    if (recursive) {
      if (!categoryPath) return true;
      return (
        postCategory === categoryPath ||
        postCategory.startsWith(`${categoryPath}/`)
      );
    }
    return postCategory === categoryPath;
  });
}

export async function getCategoryNode(
  categoryPath: string,
  lang: Lang,
): Promise<CategoryNode> {
  const meta = getCategoryMeta(categoryPath);
  const articles = await getPostsInCategory(categoryPath, lang, {
    recursive: false,
  });
  const childCategories = await Promise.all(
    meta.children.map((child) => getCategoryNode(child, lang)),
  );

  return {
    ...meta,
    articles,
    childCategories,
  };
}

export async function getRootCategories(lang: Lang): Promise<CategoryNode[]> {
  const roots = getAllCategoryPaths().filter((p) => !p.includes('/'));
  return Promise.all(roots.map((p) => getCategoryNode(p, lang)));
}

export function estimateReadingMinutes(body: string): number {
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export function formatDate(date: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(localeMeta[lang].intl, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}
