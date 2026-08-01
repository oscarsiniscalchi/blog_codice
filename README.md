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

1. Add or edit markdown under `contents/`
2. Open a pull request
3. Merge → CI builds static site → deploy to `blog.codice.uy`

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
