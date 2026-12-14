# KBeezie Content Conventions

This document defines the exact format for every Markdown file in
`content/posts/` and `content/pages/`. Follow it strictly — content
that deviates may not render correctly.

---

## File Organization

| Directory | Purpose |
|-----------|---------|
| `content/posts/` | Blog articles (type: post) |
| `content/pages/` | Static pages (type: page) |

The **slug is the filename**, minus `.md`.

- `content/posts/fail2ban-nftables-blacklists.md` → `/fail2ban-nftables-blacklists/`
- `content/pages/about.md` → `/about/`

Never put a `slug:` field in frontmatter. The filename is the only source of truth.

---

## Frontmatter

Every file begins with YAML frontmatter between `---` lines.

### Required fields

```yaml
---
title: "Page Title"
date: "YYYY-MM-DD HH:MM:SS"   # or just YYYY-MM-DD
summary: "One-paragraph summary shown on listing pages."
category: "category-slug"
tags: [tag-one, tag-two]
---
```

### Optional fields

```yaml
# Static pages only — controls menu order (lower = earlier)
position: 15

# Archived content notice
archived:
  originalDate: "December 2009"   # optional; defaults to `date` if omitted
  note: "Explanation of why this content is archived."

# Technical audit summary (for technical articles)
audit:
  summary: "What this guide documents."
  lastAudit: "Month YYYY"
  meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
  compatibility: "Optional compatibility statement."   # use OR scope, not both
  scope: "Optional scope statement."                    # use OR compatibility, not both
  updates:
    - date: "YYYY-MM-DD"
      text: "Description of the update."
```

Rules:

- `compatibility` and `scope` are mutually exclusive — use whichever word fits.
- `meta` is an array of `{label, value}` pairs — add or remove entries freely.
- `tags` are lowercase, hyphenated, comma-separated in square brackets.
- No semicolons. YAML is line-based; a value ends at the line break.

---

## Body Content

### Markdown flavor

- **GFM is ON.**
- Fenced code blocks use triple backticks with a language tag:
  ````markdown
  ```nginx
  server { ... }
  ```
  ````
- Inline code uses single backticks: `` `fastcgi_param` ``.
- Tables use GFM pipe syntax when short and simple.
- Links use `[text](/internal-slug/)`. External links with
  `target="_blank"` may stay as raw HTML if needed.

### Heading hierarchy

The article title is rendered as `##` (H2) automatically. Therefore:

- Top-level sections use `###` (H3)
- Subsections use `####` (H4)
- Never use `#` or `##` in the body — they'd conflict with the page title
- Emphasis labels (Prerequisites, Disclaimer) are **bold paragraphs**, not headings

### Pagination

Split long articles with:

```markdown
<!-- pagebreak -->
```

Place it on its own line between major sections. Content before it becomes
page 1, content after becomes page 2, and so on.

---

## Custom Blocks (`:::`)

The `:::` prefix marks a custom wrapper. It is not standard Markdown and is
processed by the build before rendering.

### Callouts

```markdown
:::info
**Informational note**

Body text with *Markdown* support.
:::

:::warning
**Warning heading**

Body text.
:::

:::danger
**Critical warning**

Body text.
:::

:::success
**Positive note**

Body text. (if enabled)
:::
```

Available types: `info`, `warning`, `danger`, `success`.

### Card grids

For self-contained cards that replace wide tables:

```markdown
:::cardgrid
:::card
**Card title**

First line (formula, signal, or summary)

Second line (explanation)
:::

:::card
**Second card title**

First line

Second line
:::
:::
```

- `:::cardgrid` opens the grid
- Each `:::card` is one cell
- `:::` closes each card, and the final `:::` closes the grid
- Card bodies support Markdown (bold, links, inline code)

Prefer bulleted lists when each row is a term/value pair. Use tables only when there are 3+ columns that need alignment.

---

## What to Avoid

- Raw `<div>` wrappers with inline styles — use `:::` blocks instead
- HTML entities in code blocks — they should be decoded already
- `<p>` tags in the body — Markdown paragraphs are just blank-line separated
- `<h2>`/`<h3>` HTML tags — use Markdown `###`/`####`
- `slug:` field in frontmatter — filename is the slug
- Semicolons in YAML — they become part of the value
- `<!-- pagebreak -->` inside a code block or `:::` block — always on its own line

---

## Example Skeleton

```markdown
---
title: "Example Article"
date: "2026-06-01"
summary: "One-paragraph summary."
category: "security"
tags: [nginx, hardening]
audit:
  summary: "What this documents."
  lastAudit: "Month YYYY"       # optional
  meta:                         # optional
    - label: "Environment"
      value: "Debian Trixie (13)"
  compatibility: "..."          # optional — technical guides
  scope: "..."                  # optional — security/reference pieces
  references: "..."             # optional — essays and cited sources
  updates:                      # optional
    - date: "YYYY-MM-DD"
      text: "..."
---

Intro paragraph.

### First section

Body content with `inline code` and a [link](/some-page/).

:::info
**Note**

A callout with Markdown inside.
:::

```nginx
server { ... }
```

<!-- pagebreak -->

### Second section (page 2)

More content.

:::cardgrid
:::card
**Card one**

Summary line

Explanation line
:::
:::
```

---

This file is the single source of truth for content format.
When in doubt, match this document.
```

# Optional — sitemap lastmod override; bump to the same date as audit.updates[0]
updated: "YYYY-MM-DD"
