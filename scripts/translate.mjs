#!/usr/bin/env node
/**
 * Generate missing / stale translations for blog posts and category metadata.
 *
 * Flags:
 *   --staged    only groups touched by staged contents/** files (hook mode)
 *   --dry-run   print plan, write nothing
 *   --report    structural summary (delegates to check-translations --report)
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  ROOT,
  absFromRel,
  discoverPosts,
  getStagedContentPaths,
  groupBySlug,
  loadLanguages,
  pickSource,
  postRelPath,
  stagedPostGroups,
} from './lib/posts.mjs';
import {
  buildI18nBlock,
  computeSourceHash,
  normalizeDateField,
  stringifyFrontmatter,
} from './lib/frontmatter.mjs';
import { mapTags } from './lib/glossary.mjs';
import { getModelId, hasApiKey, translateBody, translateString } from './lib/engine.mjs';
import { ensureCategoryTranslations } from './lib/categories.mjs';

const args = new Set(process.argv.slice(2));
const stagedMode = args.has('--staged');
const dryRun = args.has('--dry-run');
const reportMode = args.has('--report');

if (reportMode) {
  const result = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/check-translations.mjs'), '--report'],
    { stdio: 'inherit' },
  );
  process.exit(result.status ?? 1);
}

/**
 * @param {import('./lib/posts.mjs').PostFile} source
 * @param {string} targetLang
 */
async function translatePost(source, targetLang) {
  const sourceHash = computeSourceHash(source.data, source.content);
  const { body, model } = await translateBody(
    source.content,
    source.lang,
    targetLang,
  );

  let title = source.data.title ?? '';
  let description = source.data.description ?? '';
  title = (await translateString(title, source.lang, targetLang, 'title')).text;
  if (description) {
    description = (
      await translateString(description, source.lang, targetLang, 'description')
    ).text;
  }

  const tags = mapTags(
    Array.isArray(source.data.tags) ? source.data.tags : [],
    targetLang,
  );

  /** @type {Record<string, any>} */
  const data = {
    title,
    author: source.data.author,
    date: normalizeDateField(source.data.date) ?? source.data.date,
    draft: source.data.draft ?? false,
    tags,
    i18n: buildI18nBlock({
      source: source.lang,
      sourceHash,
      model: model || getModelId(),
      generated: true,
      reviewed: false,
    }),
  };

  if (description) data.description = description;
  const updated = normalizeDateField(source.data.updated);
  if (updated) data.updated = updated;
  if (source.data.image) data.image = source.data.image;

  const relPath = postRelPath(source.categoryPath, source.slug, targetLang);
  const absPath = absFromRel(relPath);
  const raw = stringifyFrontmatter(
    data,
    body.endsWith('\n') ? body : `${body}\n`,
  );

  return { relPath, absPath, raw, targetLang };
}

/** @param {string[]} pending */
function failMissingKey(pending) {
  console.error(
    'translate: need an API key to generate translations, but none is set.',
  );
  console.error('');
  console.error('Pending:');
  for (const p of pending) console.error(`  - ${p}`);
  console.error('');
  console.error('Fix:');
  console.error('  1. Add ANTHROPIC_API_KEY (or OPENAI_API_KEY) to .env');
  console.error('  2. Re-run:  npm run translate -- --staged');
  console.error(
    '  Or skip generation for this commit:  SKIP_TRANSLATE=1 git commit ...',
  );
  process.exit(1);
}

async function main() {
  if (process.env.SKIP_TRANSLATE === '1') {
    console.log('translate: SKIP_TRANSLATE=1 — skipping generation');
    return;
  }

  const languages = loadLanguages();
  /** @type {ReturnType<typeof groupBySlug>} */
  let groups = [];

  if (stagedMode) {
    const staged = getStagedContentPaths();
    const contentTouched = staged.some(
      (p) =>
        p.startsWith('contents/') &&
        (p.endsWith('.md') || p.endsWith('_category.json')),
    );
    if (!contentTouched) {
      console.log('translate: no staged content files — nothing to do');
      return;
    }
    groups = stagedPostGroups(staged, languages);
  } else {
    groups = groupBySlug(discoverPosts(languages), languages);
  }

  /** @type {{ source: any, targetLang: string, reason: 'missing' | 'stale', relPath: string }[]} */
  const jobs = [];
  /** @type {string[]} */
  const skippedReviewedStale = [];

  for (const group of groups) {
    const source = pickSource(group, languages);
    if (!source) continue;
    if (source.data.draft) continue;

    const sourceHash = computeSourceHash(source.data, source.content);

    for (const lang of languages) {
      if (lang === source.lang) continue;
      const existing = group.byLang[lang];
      const relPath = postRelPath(group.categoryPath, group.slug, lang);

      if (!existing) {
        jobs.push({ source, targetLang: lang, reason: 'missing', relPath });
        continue;
      }

      const i18n = existing.data.i18n;
      if (!i18n || typeof i18n !== 'object') {
        // Existing hand-written translation without provenance — leave alone
        continue;
      }

      if (i18n.source_hash === sourceHash) continue;

      if (i18n.reviewed === true) {
        skippedReviewedStale.push(relPath);
        continue;
      }

      jobs.push({ source, targetLang: lang, reason: 'stale', relPath });
    }
  }

  const stagedPaths = stagedMode ? getStagedContentPaths() : [];
  const runCategories =
    !stagedMode ||
    stagedPaths.some(
      (p) =>
        p.endsWith('_category.json') ||
        (p.startsWith('contents/') && p.endsWith('.md')),
    );

  if (jobs.length > 0 && !hasApiKey() && !dryRun) {
    failMissingKey(jobs.map((j) => `contents/${j.relPath}`));
  }

  /** @type {string[]} */
  const written = [];
  /** @type {string[]} */
  const planned = [];

  if (jobs.length) console.log(`translate: ${jobs.length} post job(s)`);

  for (const job of jobs) {
    const label = `contents/${job.relPath} (${job.reason})`;
    if (dryRun) {
      planned.push(label);
      console.log(`  would translate: ${label} ← ${job.source.relPath}`);
      continue;
    }

    process.stdout.write(`  translating ${label} ... `);
    try {
      const result = await translatePost(job.source, job.targetLang);
      fs.mkdirSync(path.dirname(result.absPath), { recursive: true });
      fs.writeFileSync(result.absPath, result.raw, 'utf8');
      written.push(`contents/${result.relPath}`);
      console.log('ok');
    } catch (err) {
      console.log('FAIL');
      console.error(`translate: failed on ${job.relPath}: ${err.message}`);
      process.exit(1);
    }
  }

  if (runCategories) {
    try {
      const catWrites = await ensureCategoryTranslations(languages, { dryRun });
      for (const w of catWrites) {
        if (dryRun) {
          planned.push(`${w.relPath} (${w.reason})`);
          console.log(`  would update: ${w.relPath} (${w.reason})`);
          continue;
        }
        fs.mkdirSync(path.dirname(w.absPath), { recursive: true });
        fs.writeFileSync(w.absPath, w.raw, 'utf8');
        written.push(w.relPath);
        console.log(`  updated ${w.relPath} (${w.reason})`);
      }
    } catch (err) {
      if (err.code === 'KEY_MISSING') {
        failMissingKey(err.pending ?? []);
      }
      throw err;
    }
  }

  for (const rel of skippedReviewedStale) {
    console.warn(`  warning: stale but reviewed — leaving contents/${rel}`);
  }

  if (dryRun) {
    console.log(
      `translate: dry-run — ${planned.length} change(s) planned, nothing written`,
    );
    return;
  }

  if (stagedMode && written.length > 0) {
    execFileSync('git', ['add', '--', ...written], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    console.log(`translate: staged ${written.length} generated file(s)`);
  }

  if (written.length === 0 && skippedReviewedStale.length === 0) {
    console.log('translate: nothing to do');
  } else {
    console.log(
      `translate: wrote ${written.length} file(s)` +
        (skippedReviewedStale.length
          ? `, ${skippedReviewedStale.length} reviewed-stale skipped`
          : ''),
    );
  }
}

main().catch((err) => {
  console.error(`translate: ${err.message}`);
  process.exit(1);
});
