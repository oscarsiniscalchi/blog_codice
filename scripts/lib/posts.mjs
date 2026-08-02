import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from './frontmatter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '../..');
export const CONTENTS_ROOT = path.join(ROOT, 'contents');

const LANG_SUFFIX = /_([a-z]{2})$/i;

/** @returns {string[]} */
export function loadLanguages() {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/i18n.ts'), 'utf8');
  const match = src.match(/export const languages\s*=\s*\[([^\]]+)\]/s);
  if (!match) {
    throw new Error('Could not parse languages from src/lib/i18n.ts');
  }
  const langs = [...match[1].matchAll(/['"]([a-z]{2})['"]/g)].map((m) => m[1]);
  if (langs.length === 0) {
    throw new Error('No languages found in src/lib/i18n.ts');
  }
  return langs;
}

/**
 * @param {string} id collection-style id, e.g. "innovacion/ia/mantenimiento-predictivo_es"
 * @param {string[]} languages
 */
export function parsePostId(id, languages) {
  const normalized = id.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const filename = parts.at(-1) ?? normalized;
  const match = filename.match(LANG_SUFFIX);
  const langCode = match?.[1]?.toLowerCase() ?? languages[0];
  const lang = languages.includes(langCode) ? langCode : languages[0];
  const slug = filename.replace(LANG_SUFFIX, '');
  const categoryPath = parts.slice(0, -1).join('/');
  return { slug, lang, categoryPath, id: normalized };
}

/** @param {string} relativePath path under contents/, with or without .md */
export function toPostId(relativePath) {
  return relativePath.replace(/\\/g, '/').replace(/\.md$/i, '');
}

/**
 * @param {string} categoryPath
 * @param {string} slug
 * @param {string} lang
 */
export function postRelPath(categoryPath, slug, lang) {
  const file = `${slug}_${lang}.md`;
  return categoryPath ? `${categoryPath}/${file}` : file;
}

/** @param {string} relPath */
export function absFromRel(relPath) {
  return path.join(CONTENTS_ROOT, relPath);
}

function walkMarkdown(dir, relative = '') {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
    const childRel = relative ? `${relative}/${entry.name}` : entry.name;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMarkdown(absolute, childRel));
    } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      results.push(childRel.replace(/\\/g, '/'));
    }
  }
  return results;
}

/**
 * @typedef {{
 *   relPath: string,
 *   absPath: string,
 *   id: string,
 *   slug: string,
 *   lang: string,
 *   categoryPath: string,
 *   data: Record<string, unknown>,
 *   content: string,
 *   matter: import('./frontmatter.mjs').ParsedMatter,
 * }} PostFile
 */

/** @param {string[]} [languages] */
export function discoverPosts(languages = loadLanguages()) {
  const files = walkMarkdown(CONTENTS_ROOT);
  /** @type {PostFile[]} */
  const posts = [];
  for (const relPath of files) {
    const absPath = absFromRel(relPath);
    const matter = parseFrontmatter(fs.readFileSync(absPath, 'utf8'));
    const id = toPostId(relPath);
    const parsed = parsePostId(id, languages);
    posts.push({
      relPath,
      absPath,
      id,
      ...parsed,
      data: matter.data,
      content: matter.content,
      matter,
    });
  }
  return posts;
}

/**
 * Group posts by categoryPath + slug.
 * @param {PostFile[]} posts
 * @param {string[]} languages
 */
export function groupBySlug(posts, languages = loadLanguages()) {
  /** @type {Map<string, { key: string, slug: string, categoryPath: string, byLang: Partial<Record<string, PostFile>> }>} */
  const groups = new Map();
  for (const post of posts) {
    const key = `${post.categoryPath}::${post.slug}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        slug: post.slug,
        categoryPath: post.categoryPath,
        byLang: {},
      };
      groups.set(key, group);
    }
    group.byLang[post.lang] = post;
  }
  return [...groups.values()];
}

/**
 * Prefer Spanish as source; otherwise first available language.
 * @param {{ byLang: Partial<Record<string, PostFile>> }} group
 * @param {string[]} languages
 */
export function pickSource(group, languages) {
  if (group.byLang.es) return group.byLang.es;
  for (const lang of languages) {
    if (group.byLang[lang]) return group.byLang[lang];
  }
  return null;
}

/** Staged paths under contents/, forward-slash relative to repo root. */
export function getStagedContentPaths() {
  const out = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '--', 'contents'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((p) => p.replace(/\\/g, '/'));
}

/** @param {string[]} stagedPaths repo-relative paths */
export function stagedPostGroups(stagedPaths, languages = loadLanguages()) {
  const posts = discoverPosts(languages);
  const groups = groupBySlug(posts, languages);
  const stagedIds = new Set();
  for (const p of stagedPaths) {
    if (!p.startsWith('contents/')) continue;
    const under = p.slice('contents/'.length);
    if (under.endsWith('_category.json') || under === '_glossary.json') continue;
    if (!/\.md$/i.test(under)) continue;
    stagedIds.add(toPostId(under));
  }
  return groups.filter((g) =>
    Object.values(g.byLang).some((post) => post && stagedIds.has(post.id)),
  );
}

export function listCategoryDirs(relative = '') {
  const absolute = relative ? path.join(CONTENTS_ROOT, relative) : CONTENTS_ROOT;
  if (!fs.existsSync(absolute)) return [];
  /** @type {string[]} */
  const result = [];
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const childRel = relative ? `${relative}/${entry.name}` : entry.name;
    const normalized = childRel.replace(/\\/g, '/');
    result.push(normalized);
    result.push(...listCategoryDirs(normalized));
  }
  return result;
}

/** @param {string} categoryPath */
export function categoryMetaPath(categoryPath) {
  return path.join(CONTENTS_ROOT, categoryPath, '_category.json');
}

/** @param {string} categoryPath */
export function readCategoryMeta(categoryPath) {
  const metaPath = categoryMetaPath(categoryPath);
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    return null;
  }
}
