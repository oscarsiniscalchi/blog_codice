import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  categoryMetaPath,
  listCategoryDirs,
  readCategoryMeta,
} from './posts.mjs';
import { hasApiKey, translateString } from './engine.mjs';

function humanize(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Ensure every category has title (and description, if any language has one)
 * for all configured languages.
 *
 * @param {string[]} languages
 * @param {{ dryRun?: boolean }} [opts]
 * @returns {Promise<{ relPath: string, absPath: string, raw: string, reason: string }[]>}
 */
export async function ensureCategoryTranslations(languages, { dryRun = false } = {}) {
  /** @type {{ relPath: string, absPath: string, raw: string, reason: string }[]} */
  const writes = [];

  for (const categoryPath of listCategoryDirs()) {
    const absPath = categoryMetaPath(categoryPath);
    const relPath = path.relative(ROOT, absPath).replace(/\\/g, '/');
    const existed = fs.existsSync(absPath);
    let meta = readCategoryMeta(categoryPath);

    if (!meta) {
      meta = { title: {}, description: {} };
    }
    meta.title = meta.title && typeof meta.title === 'object' ? { ...meta.title } : {};
    meta.description =
      meta.description && typeof meta.description === 'object'
        ? { ...meta.description }
        : {};

    const sourceLang =
      languages.find((l) => meta.title[l]) ??
      languages.find((l) => meta.description[l]) ??
      languages[0];

    if (!meta.title[sourceLang]) {
      meta.title[sourceLang] = humanize(
        categoryPath.split('/').filter(Boolean).at(-1) ?? categoryPath,
      );
    }

    const hasDescriptions = Object.values(meta.description).some(
      (v) => typeof v === 'string' && v.length > 0,
    );
    if (hasDescriptions && meta.description[sourceLang] === undefined) {
      meta.description[sourceLang] = '';
    }

    /** @type {string[]} */
    const filled = [];

    for (const lang of languages) {
      if (!meta.title[lang]) {
        filled.push(`title.${lang}`);
        if (!dryRun) {
          if (!hasApiKey()) {
            const err = new Error('API key missing');
            err.code = 'KEY_MISSING';
            err.pending = [relPath];
            throw err;
          }
          const { text } = await translateString(
            meta.title[sourceLang],
            sourceLang,
            lang,
            'category title',
          );
          meta.title[lang] = text;
        }
      }

      if (hasDescriptions && meta.description[lang] === undefined) {
        filled.push(`description.${lang}`);
        if (!dryRun) {
          const sourceDesc = meta.description[sourceLang] ?? '';
          if (!sourceDesc) {
            meta.description[lang] = '';
          } else {
            if (!hasApiKey()) {
              const err = new Error('API key missing');
              err.code = 'KEY_MISSING';
              err.pending = [relPath];
              throw err;
            }
            const { text } = await translateString(
              sourceDesc,
              sourceLang,
              lang,
              'category description',
            );
            meta.description[lang] = text;
          }
        }
      }
    }

    if (!existed || filled.length > 0) {
      const raw = `${JSON.stringify(
        {
          title: meta.title,
          ...(hasDescriptions || Object.keys(meta.description).length
            ? { description: meta.description }
            : {}),
        },
        null,
        2,
      )}\n`;

      const reason = !existed
        ? 'create'
        : `fill ${filled.join(', ')}`;

      if (dryRun) {
        writes.push({ relPath, absPath, raw, reason });
      } else {
        const prev = existed ? fs.readFileSync(absPath, 'utf8') : null;
        if (prev !== raw) {
          writes.push({ relPath, absPath, raw, reason });
        }
      }
    }
  }

  return writes;
}
