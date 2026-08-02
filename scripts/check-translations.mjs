#!/usr/bin/env node
/**
 * Offline validation gate for multilingual content.
 * No network, no API key. Used by pre-push and `npm run check:translations`.
 *
 * Flags:
 *   --report   print source-vs-translation structural summary
 */

import fs from 'node:fs';
import {
  categoryMetaPath,
  discoverPosts,
  groupBySlug,
  listCategoryDirs,
  loadLanguages,
  pickSource,
  readCategoryMeta,
} from './lib/posts.mjs';
import { computeSourceHash, normalizeDateField } from './lib/frontmatter.mjs';
import {
  diffStructure,
  extractStructure,
  validateFrontmatter,
} from './lib/structure.mjs';

const args = new Set(process.argv.slice(2));
const reportMode = args.has('--report');

function main() {
  const languages = loadLanguages();
  const posts = discoverPosts(languages);
  const groups = groupBySlug(posts, languages);

  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const reportLines = [];

  for (const post of posts) {
    const rawName = post.relPath.split('/').pop() ?? '';
    const langMatch = rawName.match(/_([a-z]{2})\.md$/i);
    if (langMatch && !languages.includes(langMatch[1].toLowerCase())) {
      errors.push(
        `${post.relPath}: language suffix "_${langMatch[1]}" is not in languages (${languages.join(', ')})`,
      );
    }

    const data = {
      ...post.data,
      date: normalizeDateField(post.data.date) ?? post.data.date,
      updated: normalizeDateField(post.data.updated),
    };
    errors.push(...validateFrontmatter(data, post.relPath));
  }

  for (const group of groups) {
    const source = pickSource(group, languages);
    if (!source) continue;

    const isDraft = Boolean(source.data.draft);
    const missing = languages.filter((lang) => !group.byLang[lang]);

    if (!isDraft && missing.length > 0) {
      errors.push(
        `${source.relPath}: missing language(s) ${missing.join(', ')} (slug "${group.slug}")`,
      );
    }

    // A non-draft group with no Spanish sibling is treated as a translated slug
    // that lost its join key (parsePostId groups by base filename).
    if (
      !isDraft &&
      !group.byLang.es &&
      languages.includes('es') &&
      Object.keys(group.byLang).length > 0
    ) {
      const present = Object.keys(group.byLang).join(', ');
      errors.push(
        `${group.categoryPath}/${group.slug}: translated slug has no Spanish source (found: ${present})`,
      );
    }

    const sourceStructure = extractStructure(source.content);

    if (reportMode) {
      reportLines.push(`\n## ${group.categoryPath}/${group.slug}`);
      reportLines.push(`source: ${source.lang} (${source.relPath})`);
      reportLines.push(
        `structure: headings=${sourceStructure.headings.length} code=${sourceStructure.codeFences.length} lists=${sourceStructure.listItems} links=${sourceStructure.links}`,
      );
    }

    for (const lang of languages) {
      if (lang === source.lang) continue;
      const target = group.byLang[lang];
      if (!target) continue;

      const targetStructure = extractStructure(target.content);
      const divergences = diffStructure(sourceStructure, targetStructure);
      for (const d of divergences) {
        errors.push(`${target.relPath}: structural divergence — ${d}`);
      }

      const i18n = target.data.i18n;
      if (i18n && typeof i18n === 'object' && i18n.source_hash) {
        const expected = computeSourceHash(source.data, source.content);
        if (i18n.source_hash !== expected) {
          const msg = `${target.relPath}: stale source_hash (source changed)`;
          if (i18n.reviewed === true) warnings.push(msg);
          else warnings.push(`${msg} — will regenerate on next translate`);
        }
      }

      if (reportMode) {
        reportLines.push(
          `  ${lang}: headings=${targetStructure.headings.length} code=${targetStructure.codeFences.length} lists=${targetStructure.listItems} links=${targetStructure.links}` +
            (divergences.length ? ` ⚠ ${divergences.join('; ')}` : ' ✓'),
        );
      }
    }
  }

  for (const categoryPath of listCategoryDirs()) {
    const metaPath = categoryMetaPath(categoryPath);
    const display = `contents/${categoryPath}/_category.json`;

    if (!fs.existsSync(metaPath)) {
      errors.push(`${display}: missing`);
      continue;
    }

    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      errors.push(`${display}: invalid JSON`);
      continue;
    }

    // Prefer readCategoryMeta shape when parse succeeded
    meta = readCategoryMeta(categoryPath) ?? meta;

    for (const lang of languages) {
      if (!meta.title?.[lang]) {
        errors.push(`${display}: missing title.${lang}`);
      }
      if (
        meta.description &&
        typeof meta.description === 'object' &&
        meta.description[lang] === undefined
      ) {
        errors.push(`${display}: missing description.${lang}`);
      }
    }
  }

  if (reportMode && reportLines.length) {
    console.log('Translation structure report');
    console.log(reportLines.join('\n'));
    console.log('');
  }

  for (const w of warnings) {
    console.warn(`warning: ${w}`);
  }

  if (errors.length) {
    console.error(`check-translations: ${errors.length} error(s)\n`);
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }

  console.log(
    `check-translations: ok (${posts.length} posts, ${groups.length} slugs, ${languages.join('/')})`,
  );
  if (warnings.length) {
    console.log(`  (${warnings.length} warning(s))`);
  }
}

main();
