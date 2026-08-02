# CODICE Blog

Multilingual static blog for CODICE cooperative members. Content lives as markdown in git under `contents/`.

## Quick start

```bash
npm install
npm run dev
```

Open [http://localhost:4321/es](http://localhost:4321/es).

```bash
npm run build
npm run preview
```

## Content model

```text
contents/
  _glossary.json                 → tag/term mappings for the translate script
  innovacion/                    → category /es/innovacion
    _category.json               → optional titles/descriptions per language
    ia/                          → subcategory /es/innovacion/ia
      mantenimiento-predictivo_es.md
      mantenimiento-predictivo_en.md
    hoja-de-ruta_es.md
  cooperativismo/
    gobernanza-digital_es.md
```

| Rule | Behavior |
|---|---|
| Folder | Category or subcategory |
| `article-title_es.md` | Spanish article at `/es/article-title` |
| `article-title_en.md` | English article at `/en/article-title` |
| `article-title_pt.md` | Portuguese article at `/pt/article-title` |
| Frontmatter | `title`, `description`, `author`, `date`, `updated`, `image`, `draft`, `tags` |
| `_category.json` | Optional localized category metadata |

Article URLs are flat (slug only). Category URLs mirror the folder path. If an article slug equals a category path, the category wins.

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
---
```

### Category metadata example

```json
{
  "title": { "es": "Innovación", "en": "Innovation" },
  "description": {
    "es": "Ideas y herramientas para innovar.",
    "en": "Ideas and tools to innovate."
  }
}
```

## Publishing workflow

1. Add or edit markdown under `contents/` (write in one language; usually Spanish)
2. `git commit` — the pre-commit hook generates missing translations into the same commit
3. Open a pull request
4. Merge → CI builds static site → deploy to `blog.codice.uy`

### Translations

Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY`). Hooks install via `npm install` (`prepare` → husky).

| Command | Purpose |
|---|---|
| `npm run translate` | Fill missing/stale translations for the whole repo |
| `npm run translate -- --staged` | Hook mode — only staged `contents/**` |
| `npm run translate -- --dry-run` | Print the plan, write nothing |
| `npm run check:translations` | Offline validation gate (also runs on `pre-push`) |
| `npm run check:translations -- --report` | Source-vs-translation structure summary |

Escape hatches: `SKIP_TRANSLATE=1 git commit` skips generation; `--no-verify` skips hooks.

On Windows GUI git clients, if hooks cannot find `node`, create `~/.config/husky/init.sh` that puts Node on `PATH` (Husky v9 sources it automatically). See `docs/translation-pipeline.md`.

## Stack

- [Astro](https://astro.build) (static)
- Markdown content collections
- `@astrojs/sitemap`
- Per-language RSS at `/es/rss.xml` and `/en/rss.xml`

## SEO included

- Canonical URLs + `hreflang`
- Open Graph / Twitter cards
- JSON-LD (`Blog`, `BlogPosting`, `CollectionPage`, `BreadcrumbList`)
- `sitemap-index.xml` + `robots.txt`
- RSS feeds per language
