#!/usr/bin/env node
/**
 * Apply the editorial style guide to original (source) posts via LLM.
 * Runs before translate in the pre-commit hook.
 *
 * Flags:
 *   --staged    only source posts among staged contents/** files
 *   --dry-run   print plan, write nothing
 *   --force     re-apply even when hashes match (never overrides style.reviewed: true)
 *
 * Paths:
 *   npm run style -- contents/innovacion/hoja-de-ruta_es.md
 *
 * Author control:
 *   - Edit freely after the pass, then set `style.reviewed: true` to stop overwrites
 *   - SKIP_STYLE=1 git commit — skip this pass only
 *   - --dry-run to preview which files would change
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  ROOT,
  discoverPosts,
  getStagedContentPaths,
  groupBySlug,
  loadLanguages,
  pickSource,
  toPostId,
} from './lib/posts.mjs';
import {
  computeSourceHash,
  normalizeDateField,
  stringifyFrontmatter,
} from './lib/frontmatter.mjs';
import { hasApiKey, styleBody, styleString } from './lib/engine.mjs';
import { diffStructure, extractStructure } from './lib/structure.mjs';
import {
  STYLE_GUIDE_PATH,
  buildStyleBlock,
  buildStyleSystemPrompt,
  loadStyleGuide,
  styleDecision,
} from './lib/style-guide.mjs';

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const pathArgs = argv.filter((a) => !a.startsWith('--'));
const stagedMode = flags.has('--staged');
const dryRun = flags.has('--dry-run');
const force = flags.has('--force');

/**
 * @param {import('./lib/posts.mjs').PostFile} post
 * @param {string} systemPrompt
 * @param {string} guideHash
 */
async function applyStyle(post, systemPrompt, guideHash) {
  const beforeStructure = extractStructure(post.content);

  let body;
  let model;
  let lastStructureError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await styleBody(post.content, systemPrompt);
    body = result.body;
    model = result.model;
    const divergences = diffStructure(beforeStructure, extractStructure(body));
    if (!divergences.length) {
      lastStructureError = null;
      break;
    }
    lastStructureError = new Error(
      `structural divergence after style — ${divergences.join('; ')}`,
    );
  }
  if (lastStructureError) throw lastStructureError;

  let title = post.data.title ?? '';
  let description = post.data.description ?? '';
  if (title) {
    title = (await styleString(title, systemPrompt, 'title')).text;
  }
  if (description) {
    description = (await styleString(description, systemPrompt, 'description'))
      .text;
  }

  /** @type {Record<string, any>} */
  const data = {
    title,
    author: post.data.author,
    date: normalizeDateField(post.data.date) ?? post.data.date,
    draft: post.data.draft ?? false,
    tags: Array.isArray(post.data.tags) ? post.data.tags : [],
  };
  if (description) data.description = description;
  const updated = normalizeDateField(post.data.updated);
  if (updated) data.updated = updated;
  if (post.data.image) data.image = post.data.image;

  // Preserve translation provenance if present on a hand-written source
  if (post.data.i18n) data.i18n = post.data.i18n;

  const contentHash = computeSourceHash(data, body);
  data.style = buildStyleBlock({
    guideHash,
    contentHash,
    model,
    reviewed: false,
  });

  const raw = stringifyFrontmatter(
    data,
    body.endsWith('\n') ? body : `${body}\n`,
  );

  return { relPath: post.relPath, absPath: post.absPath, raw, model };
}

/** @param {string[]} pending */
function failMissingKey(pending) {
  console.error('style: need an API key to run the style pass, but none is set.');
  console.error('');
  console.error('Pending:');
  for (const p of pending) console.error(`  - ${p}`);
  console.error('');
  console.error('Fix:');
  console.error('  1. Add ANTHROPIC_API_KEY (or OPENAI_API_KEY) to .env');
  console.error('  2. Re-run:  npm run style -- --staged');
  console.error('  Or skip style for this commit:  SKIP_STYLE=1 git commit ...');
  console.error(
    `  Style guide: ${path.relative(ROOT, STYLE_GUIDE_PATH).replace(/\\/g, '/')}`,
  );
  process.exit(1);
}

/**
 * @param {string[]} languages
 * @returns {import('./lib/posts.mjs').PostFile[]}
 */
function collectTargets(languages) {
  const posts = discoverPosts(languages);
  const groups = groupBySlug(posts, languages);
  /** @type {import('./lib/posts.mjs').PostFile[]} */
  const targets = [];

  if (pathArgs.length) {
    const wanted = new Set(
      pathArgs.map((p) => {
        const normalized = p.replace(/\\/g, '/');
        const under = normalized.startsWith('contents/')
          ? normalized.slice('contents/'.length)
          : normalized;
        return toPostId(under);
      }),
    );
    for (const group of groups) {
      const source = pickSource(group, languages);
      if (source && wanted.has(source.id)) targets.push(source);
    }
    for (const id of wanted) {
      if (!targets.some((t) => t.id === id)) {
        // Allow styling a specific non-source file if explicitly passed
        const post = posts.find((p) => p.id === id);
        if (post) targets.push(post);
        else console.warn(`style: path not found: ${id}`);
      }
    }
    return targets;
  }

  if (stagedMode) {
    const staged = getStagedContentPaths();
    const stagedIds = new Set(
      staged
        .filter((p) => p.startsWith('contents/') && /\.md$/i.test(p))
        .map((p) => toPostId(p.slice('contents/'.length))),
    );
    if (stagedIds.size === 0) return [];

    for (const group of groups) {
      const source = pickSource(group, languages);
      if (source && stagedIds.has(source.id)) targets.push(source);
    }
    return targets;
  }

  // Whole-repo: style each group's source post
  for (const group of groups) {
    const source = pickSource(group, languages);
    if (source) targets.push(source);
  }
  return targets;
}

async function main() {
  if (process.env.SKIP_STYLE === '1') {
    console.log('style: SKIP_STYLE=1 — skipping style pass');
    return;
  }

  const languages = loadLanguages();
  const { text: guideText, hash: guideHash } = loadStyleGuide();

  if (stagedMode && pathArgs.length === 0) {
    const staged = getStagedContentPaths();
    const mdStaged = staged.some(
      (p) => p.startsWith('contents/') && /\.md$/i.test(p),
    );
    if (!mdStaged) {
      console.log('style: no staged markdown content — nothing to do');
      return;
    }
  }

  const candidates = collectTargets(languages);
  /** @type {{ post: import('./lib/posts.mjs').PostFile, reason: string }[]} */
  const jobs = [];
  /** @type {{ relPath: string, reason: string }[]} */
  const skipped = [];

  for (const post of candidates) {
    const contentHash = computeSourceHash(post.data, post.content);
    const decision = styleDecision(post, guideHash, contentHash, { force });
    if (!decision.apply) {
      skipped.push({ relPath: post.relPath, reason: decision.reason });
      continue;
    }
    jobs.push({ post, reason: decision.reason });
  }

  if (jobs.length === 0) {
    console.log('style: nothing to do');
    if (skipped.length && !stagedMode) {
      for (const s of skipped) console.log(`  skip ${s.relPath} (${s.reason})`);
    }
    return;
  }

  if (!hasApiKey() && !dryRun) {
    failMissingKey(jobs.map((j) => `contents/${j.post.relPath}`));
  }

  console.log(
    `style: ${jobs.length} post(s) · guide ${path.relative(ROOT, STYLE_GUIDE_PATH).replace(/\\/g, '/')}`,
  );

  /** @type {string[]} */
  const written = [];
  /** @type {string[]} */
  const planned = [];

  for (const job of jobs) {
    const label = `contents/${job.post.relPath} (${job.reason})`;
    if (dryRun) {
      planned.push(label);
      console.log(`  would style: ${label}`);
      continue;
    }

    const systemPrompt = buildStyleSystemPrompt(job.post.lang, guideText);
    process.stdout.write(`  styling ${label} ... `);
    try {
      const result = await applyStyle(job.post, systemPrompt, guideHash);
      // Avoid rewriting if the model made no textual change beyond provenance
      const prevBody = job.post.content.replace(/\r\n/g, '\n').trim();
      const nextParsed = result.raw; // always write to refresh style block
      fs.writeFileSync(result.absPath, nextParsed, 'utf8');
      written.push(`contents/${result.relPath}`);
      const sameProse =
        prevBody ===
        result.raw
          .replace(/^---[\s\S]*?---\s*/, '')
          .replace(/\r\n/g, '\n')
          .trim();
      console.log(sameProse ? 'ok (provenance only)' : 'ok');
    } catch (err) {
      console.log('FAIL');
      console.error(`style: failed on ${job.post.relPath}: ${err.message}`);
      process.exit(1);
    }
  }

  for (const s of skipped) {
    if (s.reason === 'reviewed') {
      console.warn(`  warning: reviewed — leaving contents/${s.relPath}`);
    }
  }

  if (dryRun) {
    console.log(
      `style: dry-run — ${planned.length} change(s) planned, nothing written`,
    );
    return;
  }

  if (stagedMode && written.length > 0) {
    execFileSync('git', ['add', '--', ...written], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    console.log(`style: staged ${written.length} file(s)`);
  }

  console.log(`style: wrote ${written.length} file(s)`);
  console.log(
    '  Tip: edit the result if you like, then set style.reviewed: true to lock it.',
  );
}

main().catch((err) => {
  console.error(`style: ${err.message}`);
  process.exit(1);
});
