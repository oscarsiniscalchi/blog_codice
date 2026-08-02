import Anthropic from '@anthropic-ai/sdk';
import { formatGlossaryForPrompt, loadGlossary } from './glossary.mjs';
import { mask, tryRestore } from './mask.mjs';

const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

const LANG_NAMES = {
  es: 'Spanish (Uruguayan / Rioplatense register)',
  en: 'English',
  pt: 'Portuguese (Brazilian)',
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function getModelId() {
  if (process.env.TRANSLATE_MODEL) return process.env.TRANSLATE_MODEL;
  if (process.env.ANTHROPIC_API_KEY) return DEFAULT_ANTHROPIC_MODEL;
  if (process.env.OPENAI_API_KEY) return DEFAULT_OPENAI_MODEL;
  return DEFAULT_ANTHROPIC_MODEL;
}

export function hasApiKey() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);
}

/**
 * @param {string} sourceLang
 * @param {string} targetLang
 */
function buildSystemPrompt(sourceLang, targetLang) {
  const glossary = loadGlossary();
  const glossaryBlock = formatGlossaryForPrompt(glossary, targetLang);
  const from = LANG_NAMES[sourceLang] ?? sourceLang;
  const to = LANG_NAMES[targetLang] ?? targetLang;

  return [
    `You are a professional translator for CODICE, a Uruguayan cooperative technology consultancy.`,
    `Translate blog post prose from ${from} to ${to}.`,
    `Register: clear, practical, co-operative-sector tone. Avoid corporate buzzwords.`,
    `Source content is typically Uruguayan Spanish; keep cultural context natural in the target language.`,
    ``,
    `Rules:`,
    `- Translate only human-readable prose.`,
    `- Placeholders like ⟦T0⟧, ⟦T1⟧ must be copied verbatim and exactly once each.`,
    `- Do not add or remove headings, list items, links, or code fences.`,
    `- Keep markdown structure identical (heading levels, lists, blockquotes, emphasis).`,
    `- Do not wrap the answer in code fences or commentary — return only the translated markdown body.`,
    glossaryBlock ? `\nGlossary:\n${glossaryBlock}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * @param {{ system: string, user: string, model: string }} opts
 */
async function callAnthropic({ system, user, model }) {
  const client = new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
    timeout: TIMEOUT_MS,
  });
  const response = await client.messages.create({
    model,
    max_tokens: 8192,
    temperature: 0,
    system,
    messages: [{ role: 'user', content: user }],
  });
  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
  if (!text.trim()) throw new Error('Empty response from Anthropic');
  return text;
}

/**
 * @param {{ system: string, user: string, model: string }} opts
 */
async function callOpenAI({ system, user, model }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      const err = new Error(`OpenAI HTTP ${res.status}: ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text?.trim()) throw new Error('Empty response from OpenAI');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Shared LLM call with retry/backoff. Used by translate and style passes.
 * @param {{ system: string, user: string }} opts
 */
export async function llmComplete({ system, user }) {
  const model = getModelId();
  const provider = process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
      ? 'openai'
      : null;
  if (!provider) {
    throw new Error('No API key: set ANTHROPIC_API_KEY or OPENAI_API_KEY in .env');
  }

  let lastError;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      if (provider === 'anthropic') {
        return { text: await callAnthropic({ system, user, model }), model };
      }
      return { text: await callOpenAI({ system, user, model }), model };
    } catch (err) {
      lastError = err;
      const status = err.status ?? err.statusCode ?? err.error?.status;
      const retriable =
        status === 429 ||
        (typeof status === 'number' && status >= 500) ||
        err.name === 'AbortError' ||
        err.code === 'ETIMEDOUT';
      if (!retriable || attempt === MAX_RETRIES - 1) throw err;
      await sleep(500 * 2 ** attempt);
    }
  }
  throw lastError;
}

function stripFenceWrapper(text) {
  return text.replace(/^```(?:markdown|md)?\n?/i, '').replace(/\n?```$/i, '');
}

/**
 * Translate markdown body. Masks, calls LLM, restores. Retries on bad restore.
 * @param {string} body
 * @param {string} sourceLang
 * @param {string} targetLang
 */
export async function translateBody(body, sourceLang, targetLang) {
  const { masked, tokens } = mask(body);
  const system = buildSystemPrompt(sourceLang, targetLang);
  const user = `Translate the following markdown. Preserve every ⟦Tn⟧ placeholder exactly.\n\n${masked}`;

  let lastRestoreError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text, model } = await llmComplete({ system, user });
    const restored = tryRestore(stripFenceWrapper(text), tokens);
    if (restored != null) {
      return { body: restored, model };
    }
    lastRestoreError = new Error('Mask restore failed after translation');
  }
  throw lastRestoreError;
}

/**
 * Translate a short string (title, description, category labels).
 * @param {string} text
 * @param {string} sourceLang
 * @param {string} targetLang
 * @param {string} [hint]
 */
export async function translateString(text, sourceLang, targetLang, hint = 'phrase') {
  if (!text?.trim()) return { text: text ?? '', model: getModelId() };
  const system = buildSystemPrompt(sourceLang, targetLang);
  const user = `Translate this ${hint} to ${LANG_NAMES[targetLang] ?? targetLang}. Return only the translation, no quotes.\n\n${text}`;
  const { text: out, model } = await llmComplete({ system, user });
  return { text: out.trim().replace(/^["']|["']$/g, ''), model };
}

/**
 * Apply editorial style to a markdown body. Masks mechanical bits, restores after.
 * @param {string} body
 * @param {string} systemPrompt
 */
export async function styleBody(body, systemPrompt) {
  const { masked, tokens } = mask(body);
  const user = [
    'Rewrite the following markdown so it follows the style guide in the system prompt.',
    'Preserve every ⟦Tn⟧ placeholder exactly.',
    'Keep markdown structure identical (heading levels/count, lists, links, code fences, blockquotes).',
    'Return only the rewritten markdown body — no commentary, no wrapper fences.',
    '',
    masked,
  ].join('\n');

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text, model } = await llmComplete({ system: systemPrompt, user });
    const restored = tryRestore(stripFenceWrapper(text), tokens);
    if (restored == null) {
      lastError = new Error('Mask restore failed after style pass');
      continue;
    }
    return { body: restored, model };
  }
  throw lastError;
}

/**
 * Light style pass for a short frontmatter string.
 * @param {string} text
 * @param {string} systemPrompt
 * @param {string} [hint]
 */
export async function styleString(text, systemPrompt, hint = 'phrase') {
  if (!text?.trim()) return { text: text ?? '', model: getModelId() };
  const user = [
    `Rewrite this ${hint} to follow the style guide.`,
    'Keep the same language. Return only the rewritten text, no quotes or commentary.',
    '',
    text,
  ].join('\n');
  const { text: out, model } = await llmComplete({ system: systemPrompt, user });
  return { text: out.trim().replace(/^["']|["']$/g, ''), model };
}
