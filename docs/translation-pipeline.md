# Automated translation pipeline

Spec for generating missing language versions of blog posts on the author's
machine, before anything reaches the remote. Implemented under `scripts/`
with husky `pre-commit` / `pre-push` hooks.

## Goal

You write a post in one language and `git commit`. The commit that lands
contains every language declared in `src/lib/i18n.ts`, structurally verified.
No CI, no secrets in a remote, nothing to configure per-contributor beyond an
API key in a local `.env`.

## Constraints from the existing content model

These come from `src/lib/content.ts` and `src/content.config.ts` and are not
negotiable without changing the site itself.

**Slugs are the join key.** `parsePostId` strips the `_xx` suffix and
`getPostTranslations` groups posts by the remaining base filename. Translating a
slug silently breaks the language switcher instead of erroring. Only the suffix
changes: `mantenimiento-predictivo_es.md` → `mantenimiento-predictivo_en.md`,
same folder, same base.

**Category URLs mirror folders.** A translated post never moves directories.

**Frontmatter is typed.** `title` and `date` are required, `date` and `updated`
go through a preprocessor, and unknown keys are stripped by Zod rather than
rejected — so provenance metadata can be added before the schema knows about it.

**Language list is the source of truth.** `languages` in `src/lib/i18n.ts` drives
which files must exist. Adding `pt` there should be the only change needed to
make the pipeline start producing Portuguese.

## Architecture

```
scripts/
  style.mjs                # editorial style pass on source posts (before translate)
  translate.mjs            # generate missing/stale translations
  check-translations.mjs   # validation gate, no network, no API key
  lib/
    posts.mjs              # discover, parse, group by slug (mirrors parsePostId)
    frontmatter.mjs        # read/write, preserve field order
    mask.mjs               # protect code blocks, inline code, URLs
    engine.mjs             # LLM call, retry, chunking
    glossary.mjs           # load contents/_glossary.json
    style-guide.mjs        # load docs/style-guide.md + provenance helpers
.husky/
  pre-commit
  pre-push
docs/
  style-guide.md           # evolvable editorial prompt (injected into the model)
```

```
npm run style                         # style source posts that need it
npm run style -- --staged             # only staged source posts (hook mode)
npm run style -- --dry-run            # print plan, write nothing
npm run translate                     # whole repo, fills every gap
npm run translate -- --staged         # only staged content files (hook mode)
npm run translate -- --dry-run        # print plan, write nothing
npm run check:translations            # validation only, offline
```

The hooks are three-line wrappers around these scripts. Everything a hook does
must be runnable by hand, because hooks get bypassed and you need a way to fix
the mess afterward.

## Hook design

### Manager: husky, without lint-staged

Husky for the plumbing. **Not** lint-staged, despite it being the usual
companion — lint-staged stages the files it passed *into* a task, not files the
task creates. Every file this pipeline produces is a new file, so none of them
would be staged. Its partial-staging stash also interacts badly with a task that
writes new files. A plain `.husky/pre-commit` calling our script, which does its
own `git add`, avoids both problems.

Alternatives if husky proves annoying: `simple-git-hooks` (zero-dependency,
single JSON config, fine since we only need two hooks) or `lefthook` (Go binary,
parallel, better Windows story). Husky is the default recommendation only
because it is what everyone recognizes.

### `pre-commit` — style, then generate

```
staged markdown under contents/** ?
  → no: each script exits 0 (fast path)
  → yes: node ... scripts/style.mjs --staged      # rewrite source against docs/style-guide.md
         node ... scripts/translate.mjs --staged  # fill missing/stale languages
         each script git-adds the files it wrote
```

Style runs first so translation sees the polished source. Generated files land
**in the same commit** as the source. That keeps a post and its translations
atomic in history, which matters for the staleness hash later.

Authors keep control of style: edit after the pass, then set
`style.reviewed: true` to lock; or `SKIP_STYLE=1` for one commit.

Review happens before the commit finishes only in the sense that you see the
summary; the real review surface is `git show HEAD` or amending. Do not try to
prompt interactively from the hook — it requires reading `/dev/tty` and breaks
in VS Code and GitHub Desktop.

### `pre-push` — verify

Runs `check-translations.mjs`, which is offline and fast. This is the actual
safety net, because `pre-commit` does not run on `git merge`, `git rebase`, or
`git commit --no-verify`. Optionally `astro build` behind a flag, though it is
slow enough that most people will disable it.

### Escape hatches

`--no-verify` bypasses the hook. `SKIP_STYLE=1` / `SKIP_TRANSLATE=1` skip one
step but keep the other (and keep `pre-push` verification). Legitimate for
work-in-progress commits that should not require an API round trip.

## Windows notes

The primary machine here is Windows with PowerShell, and husky hooks run under
the bash that ships with Git for Windows. Two things follow:

- Hook bodies must be POSIX sh, no PowerShell. Keep them to a single `node`
  invocation and put all logic in the `.mjs` files.
- GUI git clients frequently lack `node` on their PATH, which is the most
  common husky failure on Windows. Husky v9 sources `~/.config/husky/init.sh`
  if present; document that as the fix rather than debugging it per-client.

Add `.husky/* text eol=lf` to `.gitattributes` so `core.autocrlf` does not
produce hooks with CRLF line endings that bash refuses to run.

## Secrets and offline behavior

The API key lives in a gitignored `.env`. Node 22 (already required by
`engines`) reads it natively via `--env-file-if-exists`, so no `dotenv`
dependency.

Behavior when the key is missing or the network is down:

- nothing to generate → succeed silently, the common case thanks to hash caching
- something to generate → fail the commit with the exact command to run once
  you have a key, plus the `SKIP_TRANSLATE=1` hint

Silently committing a half-translated post is the one outcome worth blocking on.
A hard timeout (30s per file) keeps a hanging API from wedging the commit.

## Engine

LLM API (Anthropic or OpenAI) called from `engine.mjs`. The script owns every
mechanical decision — which file, which folder, which frontmatter keys carry
over — and the model only ever sees masked prose plus the glossary. That
boundary is what keeps output deterministic in the ways that matter.

Requirements: temperature 0, system prompt carrying the glossary and the
register of the blog (co-operative sector, Uruguayan Spanish as source), retry
with backoff on 429/5xx, and hard failure rather than a partial write if the
response does not round-trip through the mask restore step.

### Masking

Before text reaches the model, replace with opaque placeholders: fenced code
blocks, inline code spans, URLs inside link targets, image paths, and HTML
comments. Restore after. Link *text* is translated, link *targets* are not.

Restoration must be verified — if any placeholder is missing or duplicated,
discard and retry, then fail. A translation that ate a code block is worse than
no translation.

### Frontmatter handling

| Field | Treatment |
|---|---|
| `title`, `description` | Translated |
| `tags` | Mapped through the glossary, never free-translated |
| `date`, `updated`, `author`, `image`, `draft` | Copied verbatim |
| `i18n` | Written by the script |

Tag mapping matters more than it looks: the existing pair already diverges
(`ia, operaciones` → `ai, operations`), and free translation drifts to
`artificial-intelligence` on the next post, fragmenting tag pages.

### Provenance

Generated files carry an `i18n` block:

```yaml
i18n:
  source: es
  source_hash: sha256:9f2c1b…
  generated: true
  reviewed: false
  model: claude-…
  generated_at: 2026-08-01
```

`source_hash` covers the source body plus the translated frontmatter fields.
It drives three decisions:

- hash matches → skip, so re-runs and `--amend` cost nothing
- hash differs and `reviewed: false` → regenerate in place
- hash differs and `reviewed: true` → leave alone, report as stale

A human who edits a translation flips `reviewed: true`, and the pipeline stops
overwriting them. This is what makes the hook cheap enough to run on every
commit: the second commit touching a post regenerates nothing.

### Glossary

`contents/_glossary.json`, loaded into the system prompt and used directly for
tag mapping:

```json
{
  "tags": { "ia": "ai", "operaciones": "operations" },
  "locked": ["CODICE", "codice.uy"],
  "terms": { "cooperativa": "cooperative", "socio": "member" }
}
```

### Categories

A new folder without `_category.json`, or one missing a language key, gets it
generated the same way. Without this, `getCategoryMeta` falls back to a
humanized slug and English readers see Spanish category names in navigation.

## Validation gate

`check-translations.mjs` runs with no API key and no network, from `pre-push`
and by hand. It fails on:

- a non-draft post missing any language in `languages`
- frontmatter that does not parse or violates the collection schema
- a translated slug (a base filename with no matching sibling group)
- structural divergence from the source: heading count and levels, fenced code
  block count and languages, list item count, link count
- a `_category.json` missing a language key
- a stale `source_hash` on a `reviewed: true` file (warning, not failure)

Structural divergence is the check that earns its keep. It catches the specific
way LLM translation fails — a dropped list item, a swallowed blockquote — which
`astro build` will happily compile.

## Phases

**Phase 0 — validator and hook plumbing.** `check-translations.mjs`, husky,
`pre-push`. Offline, no API key, no AI. Immediately stops half-translated posts
from being pushed, and gives the later phases something to be graded by.

**Phase 1 — local generation.** `translate.mjs` with masking and frontmatter
rules, wired into `pre-commit`. Fills missing languages only; ignores staleness.
Smallest thing that removes the manual work.

**Phase 2 — staleness.** `source_hash` and the `reviewed` flag, regeneration of
drifted translations. Requires backfilling `i18n` blocks into the three post
pairs that exist today. Until this lands, `pre-commit` re-translating on every
commit would be wasteful, so Phase 1 should skip any file that already exists.

**Phase 3 — glossary and categories.** `_glossary.json`, tag mapping,
`_category.json` generation, and a `--report` mode that prints a source-vs-
translation structural summary for review.

## Open questions

- Should `pt` or another third language be planned for, or is `es`/`en` stable?
  Affects whether the glossary is keyed per target language from the start.
- Do translations of a `draft: true` post get generated, or deferred until the
  source is un-drafted? Generating early costs tokens on posts that may change
  substantially; deferring means the un-draft commit triggers a burst.
- Is `es` always the source, or can a post originate in `en`? The script can
  infer source from which sibling exists, but the glossary direction and the
  prompt's register guidance both assume a fixed source today.
- Are there other contributors? A hook-only design means anyone who clones
  without running `npm install` — which is what installs husky via `prepare` —
  silently has no protection at all. With one author this is a non-issue; with
  three it is the main weakness of this approach versus CI.

## Dependencies to add

`husky` and `gray-matter` as devDependencies, the LLM SDK as a devDependency
(it never ships to the browser), and a `"prepare": "husky"` script so hooks
install on `npm install`.
