/**
 * Protect mechanical markdown from the LLM, then restore after translation.
 *
 * Protected: fenced code, inline code, link/image targets, HTML comments.
 * Link/image *text* stays visible so it can be translated.
 */

const PLACEHOLDER = (i) => `⟦T${i}⟧`;
const PLACEHOLDER_RE = /⟦T(\d+)⟧/g;

/**
 * @param {string} text
 * @returns {{ masked: string, tokens: string[] }}
 */
export function mask(text) {
  /** @type {string[]} */
  const tokens = [];
  let out = text;

  const stash = (value) => {
    const i = tokens.length;
    tokens.push(value);
    return PLACEHOLDER(i);
  };

  // Fenced code blocks (``` or ~~~), including info string
  out = out.replace(
    /(^|\n)(```|~~~)([^\n]*)\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g,
    (_full, lead, fence, info, body) =>
      `${lead}${stash(`${fence}${info}\n${body}\n${fence}`)}`,
  );

  // HTML comments
  out = out.replace(/<!--[\s\S]*?-->/g, (m) => stash(m));

  // Images: ![alt](target "title") — protect target (+ optional title), keep alt
  out = out.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_m, alt, target, title) => {
      const inner = title != null ? `${target} "${title}"` : target;
      return `![${alt}](${stash(inner)})`;
    },
  );

  // Links: [text](target "title") — protect target, keep text.
  // Negative lookbehind skips images already rewritten as ![alt](⟦Tn⟧).
  out = out.replace(
    /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_m, label, target, title) => {
      const inner = title != null ? `${target} "${title}"` : target;
      return `[${label}](${stash(inner)})`;
    },
  );

  // Inline code (after fences so backticks inside fences are already gone)
  out = out.replace(/`+[^`\n]+`+/g, (m) => stash(m));

  return { masked: out, tokens };
}

/**
 * @param {string} masked
 * @param {string[]} tokens
 */
export function restore(masked, tokens) {
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const match of masked.matchAll(PLACEHOLDER_RE)) {
    const i = Number(match[1]);
    counts.set(i, (counts.get(i) ?? 0) + 1);
  }

  for (let i = 0; i < tokens.length; i++) {
    const n = counts.get(i) ?? 0;
    if (n === 0) {
      throw new Error(`Missing placeholder ⟦T${i}⟧ after translation`);
    }
    if (n > 1) {
      throw new Error(`Placeholder ⟦T${i}⟧ appears ${n} times (expected 1)`);
    }
  }

  for (const i of counts.keys()) {
    if (i < 0 || i >= tokens.length) {
      throw new Error(`Unexpected placeholder ⟦T${i}⟧ after translation`);
    }
  }

  return masked.replace(PLACEHOLDER_RE, (_m, idx) => tokens[Number(idx)]);
}

/**
 * Try restore; return null on failure instead of throwing.
 * @param {string} masked
 * @param {string[]} tokens
 */
export function tryRestore(masked, tokens) {
  try {
    return restore(masked, tokens);
  } catch {
    return null;
  }
}
