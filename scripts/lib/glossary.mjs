import fs from 'node:fs';
import path from 'node:path';
import { CONTENTS_ROOT } from './posts.mjs';

const GLOSSARY_PATH = path.join(CONTENTS_ROOT, '_glossary.json');

/**
 * @typedef {{
 *   tags?: Record<string, string> | Record<string, Record<string, string>>,
 *   locked?: string[],
 *   terms?: Record<string, string> | Record<string, Record<string, string>>,
 * }} Glossary
 */

/** @returns {Glossary} */
export function loadGlossary() {
  if (!fs.existsSync(GLOSSARY_PATH)) {
    return { tags: {}, locked: [], terms: {} };
  }
  try {
    return JSON.parse(fs.readFileSync(GLOSSARY_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to parse contents/_glossary.json: ${err.message}`);
  }
}

/**
 * Resolve a map that is either flat (es→en) or nested by target language.
 * @param {Record<string, string> | Record<string, Record<string, string>> | undefined} map
 * @param {string} targetLang
 * @returns {Record<string, string>}
 */
function resolveLangMap(map, targetLang) {
  if (!map || typeof map !== 'object') return {};
  const nested = map[targetLang];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    // Heuristic: nested-by-lang if values are objects; flat if values are strings
    const values = Object.values(map);
    if (values.every((v) => typeof v === 'string')) {
      // Flat map — only meaningful for en today
      return /** @type {Record<string, string>} */ (map);
    }
    return /** @type {Record<string, string>} */ (nested);
  }
  if (Object.values(map).every((v) => typeof v === 'string')) {
    return /** @type {Record<string, string>} */ (map);
  }
  return {};
}

/**
 * Map tags through the glossary. Unknown tags pass through unchanged.
 * @param {string[]} tags
 * @param {string} targetLang
 * @param {Glossary} [glossary]
 */
export function mapTags(tags, targetLang, glossary = loadGlossary()) {
  const table = resolveLangMap(glossary.tags, targetLang);
  return tags.map((tag) => table[tag] ?? tag);
}

/**
 * @param {Glossary} glossary
 * @param {string} targetLang
 */
export function formatGlossaryForPrompt(glossary, targetLang) {
  const terms = resolveLangMap(glossary.terms, targetLang);
  const tags = resolveLangMap(glossary.tags, targetLang);
  const locked = glossary.locked ?? [];

  const lines = [];
  if (locked.length) {
    lines.push('Do not translate these locked terms; keep them exactly:');
    for (const term of locked) lines.push(`- ${term}`);
  }
  if (Object.keys(terms).length) {
    lines.push('Preferred term mappings:');
    for (const [from, to] of Object.entries(terms)) {
      lines.push(`- ${from} → ${to}`);
    }
  }
  if (Object.keys(tags).length) {
    lines.push('Tag mappings (already applied in frontmatter; keep consistent in prose when relevant):');
    for (const [from, to] of Object.entries(tags)) {
      lines.push(`- ${from} → ${to}`);
    }
  }
  return lines.join('\n');
}
