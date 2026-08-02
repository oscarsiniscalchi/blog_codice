/**
 * Structural fingerprints used by the validation gate and --report.
 */

/**
 * @typedef {{
 *   headings: { level: number, text: string }[],
 *   headingLevels: number[],
 *   codeFences: { lang: string }[],
 *   listItems: number,
 *   links: number,
 * }} Structure
 */

/** @param {string} content */
export function extractStructure(content) {
  const text = content.replace(/\r\n/g, '\n');

  /** @type {{ level: number, text: string }[]} */
  const headings = [];
  for (const match of text.matchAll(/^(#{1,6})\s+(.+?)\s*$/gm)) {
    headings.push({ level: match[1].length, text: match[2].trim() });
  }

  /** @type {{ lang: string }[]} */
  const codeFences = [];
  for (const match of text.matchAll(/^```([^\n`]*)\n([\s\S]*?)^```/gm)) {
    codeFences.push({ lang: (match[1] || '').trim().toLowerCase() });
  }

  // List items: lines starting with -, *, +, or ordered "1."
  const listItems = (text.match(/^(?:[ \t]*[-*+]|\s*\d+\.)\s+\S/gm) ?? []).length;

  // Markdown links + images count as links for divergence checks
  const links = (text.match(/!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)/g) ?? []).length;

  return {
    headings,
    headingLevels: headings.map((h) => h.level),
    codeFences,
    listItems,
    links,
  };
}

/**
 * @param {Structure} source
 * @param {Structure} target
 * @returns {string[]} human-readable divergence messages
 */
export function diffStructure(source, target) {
  /** @type {string[]} */
  const issues = [];

  if (source.headings.length !== target.headings.length) {
    issues.push(
      `heading count ${target.headings.length} != source ${source.headings.length}`,
    );
  } else {
    for (let i = 0; i < source.headingLevels.length; i++) {
      if (source.headingLevels[i] !== target.headingLevels[i]) {
        issues.push(
          `heading[${i}] level ${target.headingLevels[i]} != source ${source.headingLevels[i]}`,
        );
      }
    }
  }

  if (source.codeFences.length !== target.codeFences.length) {
    issues.push(
      `fenced code count ${target.codeFences.length} != source ${source.codeFences.length}`,
    );
  } else {
    for (let i = 0; i < source.codeFences.length; i++) {
      if (source.codeFences[i].lang !== target.codeFences[i].lang) {
        issues.push(
          `code fence[${i}] lang "${target.codeFences[i].lang}" != source "${source.codeFences[i].lang}"`,
        );
      }
    }
  }

  if (source.listItems !== target.listItems) {
    issues.push(`list items ${target.listItems} != source ${source.listItems}`);
  }

  if (source.links !== target.links) {
    issues.push(`links ${target.links} != source ${source.links}`);
  }

  return issues;
}

/**
 * Validate collection-schema-ish frontmatter without Astro.
 * @param {Record<string, any>} data
 * @param {string} relPath
 * @returns {string[]}
 */
export function validateFrontmatter(data, relPath) {
  /** @type {string[]} */
  const errors = [];
  if (typeof data.title !== 'string' || !data.title.trim()) {
    errors.push(`${relPath}: missing required title`);
  }
  if (data.date == null || data.date === '') {
    errors.push(`${relPath}: missing required date`);
  } else {
    const ok =
      data.date instanceof Date ||
      (typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(data.date));
    if (!ok) errors.push(`${relPath}: date must be YYYY-MM-DD`);
  }
  if (data.tags != null && !Array.isArray(data.tags)) {
    errors.push(`${relPath}: tags must be an array`);
  }
  if (data.draft != null && typeof data.draft !== 'boolean') {
    errors.push(`${relPath}: draft must be a boolean`);
  }
  return errors;
}
