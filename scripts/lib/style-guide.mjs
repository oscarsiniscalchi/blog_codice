import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './posts.mjs';

export const STYLE_GUIDE_PATH = path.join(ROOT, 'docs/style-guide.md');

/**
 * @returns {{ text: string, hash: string, absPath: string }}
 */
export function loadStyleGuide() {
  if (!fs.existsSync(STYLE_GUIDE_PATH)) {
    throw new Error(
      `Style guide missing: ${path.relative(ROOT, STYLE_GUIDE_PATH)}. Create docs/style-guide.md`,
    );
  }
  const text = fs.readFileSync(STYLE_GUIDE_PATH, 'utf8').replace(/\r\n/g, '\n');
  const hash = `sha256:${crypto.createHash('sha256').update(text).digest('hex')}`;
  return { text, hash, absPath: STYLE_GUIDE_PATH };
}

/**
 * @param {string} lang
 * @param {string} guideText
 */
export function buildStyleSystemPrompt(lang, guideText) {
  const langLabel =
    {
      es: 'Spanish (Uruguayan / Rioplatense register)',
      en: 'English',
      pt: 'Portuguese (Brazilian)',
    }[lang] ?? lang;

  return [
    `You are an editorial style editor for CODICE Blog.`,
    `Revise the author's draft in ${langLabel}. Keep the same language — do not translate.`,
    `Apply the style guide below. Preserve meaning, facts, and markdown structure.`,
    `Placeholders like ⟦T0⟧ must be copied verbatim and exactly once each.`,
    `Do not wrap the answer in code fences or add commentary.`,
    ``,
    `--- STYLE GUIDE ---`,
    guideText.trim(),
    `--- END STYLE GUIDE ---`,
  ].join('\n');
}

/**
 * @param {{
 *   guideHash: string,
 *   contentHash: string,
 *   model: string,
 *   reviewed?: boolean,
 * }} opts
 */
export function buildStyleBlock({
  guideHash,
  contentHash,
  model,
  reviewed = false,
}) {
  const today = new Date();
  const applied_at = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');

  return {
    guide_hash: guideHash,
    content_hash: contentHash,
    applied: true,
    reviewed,
    model,
    applied_at,
  };
}

/**
 * Decide whether a source post needs a style pass.
 * @param {import('./posts.mjs').PostFile} post
 * @param {string} guideHash
 * @param {string} contentHash
 * @param {{ force?: boolean }} [opts]
 * @returns {{ apply: boolean, reason: string }}
 */
export function styleDecision(post, guideHash, contentHash, { force = false } = {}) {
  if (post.data.i18n?.generated === true) {
    return { apply: false, reason: 'generated-translation' };
  }

  const style = post.data.style;
  // reviewed always wins — even --force — so authors keep the last word
  if (style?.reviewed === true) {
    return { apply: false, reason: 'reviewed' };
  }

  if (force) {
    return { apply: true, reason: 'force' };
  }

  if (!style || typeof style !== 'object') {
    return { apply: true, reason: 'missing' };
  }

  if (style.guide_hash !== guideHash) {
    return { apply: true, reason: 'guide-changed' };
  }

  if (style.content_hash !== contentHash) {
    return { apply: true, reason: 'content-changed' };
  }

  return { apply: false, reason: 'up-to-date' };
}
