# CODICE Blog

Multilingual static blog for CODICE cooperative members. Content lives as
markdown in git under `contents/`. Supported languages come from
`src/lib/i18n.ts`: **Spanish (`es`)**, **English (`en`)**, and **Portuguese (`pt`)**.

## Quick start

Requires **Node.js ≥ 22.12**.

```bash
npm install
cp .env.example .env   # add ANTHROPIC_API_KEY (or OPENAI_API_KEY)
npm run dev
```

Open [http://localhost:4321/es](http://localhost:4321/es) (also `/en`, `/pt`).

```bash
npm run build
npm run preview
```

`npm install` runs Husky via the `prepare` script so git hooks are set up locally.

## Content model

```text
contents/
  _glossary.json                 → tag/term mappings for the translate script
  innovacion/                    → category /es/innovacion
    _category.json               → titles/descriptions per language
    ia/                          → subcategory /es/innovacion/ia
      mantenimiento-predictivo_es.md
      mantenimiento-predictivo_en.md
      mantenimiento-predictivo_pt.md
    hoja-de-ruta_es.md
  cooperativismo/
    gobernanza-digital_es.md

docs/
  style-guide.md                 → editorial prompt for the style pass
  translation-pipeline.md        → full pipeline spec
```

| Rule | Behavior |
|---|---|
| Folder | Category or subcategory |
| `article-title_es.md` | Spanish article at `/es/article-title` |
| `article-title_en.md` | English article at `/en/article-title` |
| `article-title_pt.md` | Portuguese article at `/pt/article-title` |
| Slug join key | Base filename without `_xx`; language switcher groups siblings |
| Frontmatter | `title`, `description`, `author`, `date`, `updated`, `image`, `draft`, `tags`, plus optional `style` / `i18n` provenance |
| `_category.json` | Localized category metadata (every language in `languages`) |
| `_glossary.json` | Tag/term maps used when translating (keyed by target language) |

Article URLs are flat (slug only). Category URLs mirror the folder path. If an
article slug equals a category path, the category wins.

Languages are driven by `languages` in `src/lib/i18n.ts`. Adding another code
there is what makes the pipeline expect (and generate) that language.

### Frontmatter example

```yaml
---
title: "Mantenimiento predictivo en cooperativas"
description: "Cómo reducir detenciones con sensores y datos simples."
author: "Matías Verges"
date: 2026-07-15
updated: 2026-07-20
draft: false
tags:
  - ia
style:
  guide_hash: sha256:…
  content_hash: sha256:…
  applied: true
  reviewed: false          # set true after you personally edit the styled text
  model: claude-…
  applied_at: 2026-08-02
---
```

Translated siblings carry an `i18n` block instead (or as well, if hand-maintained):

```yaml
i18n:
  source: es
  source_hash: sha256:…
  generated: true
  reviewed: false          # set true to stop automatic regeneration
  model: claude-…
  generated_at: 2026-08-02
```

### Category metadata example

```json
{
  "title": {
    "es": "Innovación",
    "en": "Innovation",
    "pt": "Inovação"
  },
  "description": {
    "es": "Ideas y herramientas para innovar.",
    "en": "Ideas and tools to innovate.",
    "pt": "Ideias e ferramentas para inovar."
  }
}
```

## Publishing workflow

1. Write or edit a post under `contents/` in one language (usually Spanish).
2. `git add` + `git commit` — the pre-commit hook runs:
   1. **Style pass** on the source post (`docs/style-guide.md`)
   2. **Translate** into every missing/stale language in `languages`
3. Review with `git show` (or amend). Edit the styled source if you want; set
   `style.reviewed: true` when you are happy so later commits do not overwrite it.
4. Open a pull request.
5. Merge → CI builds the static site → deploy to `blog.codice.uy`.

Draft posts (`draft: true`) are skipped by translation until they are published.
The style pass still applies to source drafts when you run it or stage them.

Everything the hook does is also runnable by hand (hooks get bypassed; you need
a way to fix the mess afterward).

## Local AI pipeline

Copy `.env.example` to `.env` (gitignored). Node 22 reads it via
`--env-file-if-exists` — no dotenv dependency.

```bash
ANTHROPIC_API_KEY=…          # preferred
# OPENAI_API_KEY=…           # alternative
# TRANSLATE_MODEL=…          # optional model override
```

### Style pass

Rewrites the **source** post against [`docs/style-guide.md`](docs/style-guide.md)
before translation. Goal: formal enough to trust, accessible for boards and
non-technical teams evaluating technology or process innovation. Evolve that
file over time; a guide change re-triggers the pass on posts that are not
`style.reviewed: true`.

| Command | Purpose |
|---|---|
| `npm run style` | Style all source-language posts that need it |
| `npm run style -- --staged` | Hook mode — staged source posts only |
| `npm run style -- --dry-run` | Print the plan, write nothing |
| `npm run style -- --force` | Re-apply even when hashes match (never overrides `reviewed`) |
| `npm run style -- contents/path/post_es.md` | Style one file |

**Author control**

- Edit the result after the pass.
- Set `style.reviewed: true` to lock your version.
- `SKIP_STYLE=1 git commit` skips only the style step.

### Translations

Fills missing language files and regenerates stale ones (`i18n.source_hash` out
of date and `reviewed: false`). Tags go through `contents/_glossary.json`, not
free translation. Code fences, inline code, link targets, and HTML comments are
masked before the model sees the text.

| Command | Purpose |
|---|---|
| `npm run translate` | Fill missing/stale translations for the whole repo |
| `npm run translate -- --staged` | Hook mode — staged `contents/**` only |
| `npm run translate -- --dry-run` | Print the plan, write nothing |
| `npm run translate -- --report` | Structural source-vs-translation summary |
| `npm run check:translations` | Offline validation gate (also on `pre-push`) |
| `npm run check:translations -- --report` | Same report, validation only |

`check:translations` fails on missing languages for non-draft posts, bad
frontmatter, translated slugs without a Spanish source, structural divergence
(headings, code fences, lists, links), and incomplete `_category.json` keys.
Stale `reviewed: true` translations warn but do not fail.

**Author control**

- Set `i18n.reviewed: true` on a translation you edited by hand.
- `SKIP_TRANSLATE=1 git commit` skips only translation.
- `--no-verify` skips the whole hook (style + translate).

### Git hooks

| Hook | Runs |
|---|---|
| `pre-commit` | `style.mjs --staged` then `translate.mjs --staged` |
| `pre-push` | `check-translations.mjs` (offline, no API key) |

On Windows GUI git clients, if hooks cannot find `node`, create
`~/.config/husky/init.sh` that puts Node on `PATH` (Husky v9 sources it). Hook
scripts use LF line endings (see `.gitattributes`). Full design notes:
[`docs/translation-pipeline.md`](docs/translation-pipeline.md).

### Scripts layout

```text
scripts/
  style.mjs
  translate.mjs
  check-translations.mjs
  lib/
    posts.mjs          # discover / parse / group by slug
    frontmatter.mjs    # read/write + hashes
    mask.mjs           # protect code, URLs, comments
    engine.mjs         # LLM call, retry, style + translate
    glossary.mjs
    style-guide.mjs
    categories.mjs
    structure.mjs      # structural fingerprints for validation
```

## Stack

- [Astro](https://astro.build) (static)
- Markdown content collections
- `@astrojs/sitemap`
- Per-language RSS at `/es/rss.xml`, `/en/rss.xml`, `/pt/rss.xml`
- Local content pipeline: Husky + Anthropic/OpenAI (devDependencies only)

## SEO included

- Canonical URLs + `hreflang` (`es-UY`, `en`, `pt-BR`, plus `x-default`)
- Open Graph / Twitter cards
- JSON-LD (`Blog`, `BlogPosting`, `CollectionPage`, `BreadcrumbList`)
- `sitemap-index.xml` + `robots.txt`
- RSS feeds per language
