import crypto from 'node:crypto';
import matter from 'gray-matter';

const FIELD_ORDER = [
  'title',
  'description',
  'author',
  'date',
  'updated',
  'image',
  'draft',
  'tags',
  'style',
  'i18n',
];

/**
 * @typedef {{
 *   data: Record<string, any>,
 *   content: string,
 *   matter: string,
 * }} ParsedMatter
 */

/** @param {string} raw */
export function parseFrontmatter(raw) {
  const parsed = matter(raw);
  return {
    data: parsed.data ?? {},
    content: parsed.content.replace(/^\r?\n/, ''),
    matter: parsed.matter,
  };
}

/** @param {unknown} value */
function formatScalar(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (value instanceof Date) {
    // Prefer calendar day from UTC components (js-yaml date quirk)
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
      return value.slice(0, 10);
    }
    // Safe unquoted YAML identifiers / simple tokens
    if (
      /^[A-Za-z0-9_./:+-]+$/.test(value) &&
      !['true', 'false', 'null', 'yes', 'no', 'on', 'off'].includes(
        value.toLowerCase(),
      )
    ) {
      return value;
    }
    return JSON.stringify(value);
  }
  return JSON.stringify(String(value));
}

/** @param {unknown} value @param {number} indent */
function formatYamlValue(value, indent = 0) {
  const pad = '  '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object' && !(item instanceof Date)) {
          const nested = formatYamlValue(item, indent + 1);
          return `\n${pad}- ${nested.trimStart()}`;
        }
        return `\n${pad}- ${formatScalar(item)}`;
      })
      .join('');
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return '{}';
    return entries
      .map(([k, v]) => {
        if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
          return `\n${pad}${k}:${formatYamlValue(v, indent + 1)}`;
        }
        if (Array.isArray(v)) {
          const body = formatYamlValue(v, indent + 1);
          return `\n${pad}${k}:${body}`;
        }
        return `\n${pad}${k}: ${formatScalar(v)}`;
      })
      .join('');
  }
  return ` ${formatScalar(value)}`;
}

/**
 * Serialize frontmatter + body, preserving a stable field order.
 * @param {Record<string, any>} data
 * @param {string} content
 */
export function stringifyFrontmatter(data, content) {
  const keys = [
    ...FIELD_ORDER.filter((k) => data[k] !== undefined),
    ...Object.keys(data).filter((k) => !FIELD_ORDER.includes(k) && data[k] !== undefined),
  ];

  let yaml = '';
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) {
      yaml += `${key}:${formatYamlValue(value, 1)}\n`;
    } else if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
      yaml += `${key}:${formatYamlValue(value, 1)}\n`;
    } else {
      yaml += `${key}: ${formatScalar(value)}\n`;
    }
  }

  const body = content.replace(/^\r?\n+/, '').replace(/\s+$/, '\n');
  return `---\n${yaml}---\n\n${body}`;
}

/**
 * Hash of source fields that drive translation: title, description, tags, body.
 * @param {{ title?: string, description?: string, tags?: string[] }} data
 * @param {string} content
 */
export function computeSourceHash(data, content) {
  const payload = JSON.stringify({
    title: data.title ?? '',
    description: data.description ?? '',
    tags: data.tags ?? [],
    body: content.replace(/\r\n/g, '\n'),
  });
  return `sha256:${crypto.createHash('sha256').update(payload).digest('hex')}`;
}

/**
 * @param {{
 *   source: string,
 *   sourceHash: string,
 *   model: string,
 *   generated?: boolean,
 *   reviewed?: boolean,
 * }} opts
 */
export function buildI18nBlock({
  source,
  sourceHash,
  model,
  generated = true,
  reviewed = false,
}) {
  const today = new Date();
  const generated_at = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');

  return {
    source,
    source_hash: sourceHash,
    generated,
    reviewed,
    model,
    generated_at,
  };
}

/** Normalize date-like values from gray-matter to YYYY-MM-DD strings. */
export function normalizeDateField(value) {
  if (value == null) return undefined;
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    // gray-matter/js-yaml parses bare dates as UTC midnight
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  }
  return value;
}
