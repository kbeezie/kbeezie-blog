---
title: "Bludit Pro 3.22.0: A Production Stability Audit"
date: "2026-05-27 16:27:46"
summary: "Before deploying Bludit Pro to a live site, I read the source code. Eight findings later — including a predictable preview token that exposed draft content — here's what I patched in my own build and why it matters for anyone running the same CMS."
category: "security"
tags: [bludit,security]
audit:
    summary: "This transparency report documents production patches applied to the BrownBear build of Bludit Pro 3.22.0 before deployment. It is not a vulnerability disclosure — findings were reported to the developer on May 10, 2026 — but rather an accountability record for other administrators running the same software."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Bludit"
      value: "Pro 3.22.0 (BrownBear Build)"
    - label: "PHP-FPM"
      value: "8.5.12"
    scope: "This audit focused on the request lifecycle, content protection, scheduler execution, database integrity, and plugin hooks. Backend theme rendering, third-party plugin internals, and the install/upgrade process were outside scope."
    updates:
    - date: "2026-12-14"
      text: "kbeezie.com moved to a static Next.js export. This article documents the previous stack and remains accurate as a guide; it no longer describes this site's own infrastructure."
    - date: "2026-11-10"
      text: "Re-verified upstream status — Bludit Pro remains at 3.22.0 (BrownBear, released 2026-05-10) with no superseding release. All production patches documented here remain current and in effect on this site's production install."
    - date: "2026-05-22"
      text: "Initial publication. Eight patches documented: predictable preview token (critical, merged upstream), broken title tag on non-existent taxonomy pages, missing scheduler hook argument, database race condition, quick-search draft leak between user roles, inflated reading time from HTML entities, undefined plugin index, and missing MIME type verification in API image uploads. All patches are live in production."
---

I run a few sites on Bludit — a flat-file CMS that stores content as HTML files and configuration as JSON on disk. No database, no PHP-FPM gymnastics, no attack surface that scales with every plugin I install. It's a quiet platform, which is why I like it. There's a [free version](https://www.bludit.com/) and a [Pro build on Patreon](https://www.patreon.com/posts/bludit-pro-v3-22-158261528) — the patches in this article were applied to the Pro release, but every finding targets code that's shared between both.

But "quiet platform" and "production-ready" aren't the same thing. I didn't set out to audit Bludit. I was building themes and plugins for it, and the available documentation wasn't always lining up with what the code actually did. To figure out how things worked, I had to trace the request lifecycle myself — how a URL becomes a page, how authentication gets checked, how the scheduler fires, how the database handles concurrent writes. If something didn't sit right along the way, I dug deeper.

This is my accountability routine. I do it because the server I'm hardening with nftables and fail2ban deserves software that's been looked at with the same scrutiny I give my Nginx config. And I share these findings because other administrators running the same software deserve to know what I found — not as a cautionary tale, but as a reference. Here's what I changed. Here's why. If it applies to your install, use it. If it doesn't, at least you know what questions to ask.

These patches were applied to the BrownBear build of Bludit Pro 3.22.0 — the upstream release maintained by the Bludit developer — before it ever served a page on this domain. They've been running in production since May 2026.

**Status as of November 10, 2026:**  Bludit Pro remains at 3.22.0 (BrownBear, released May 10, 2026) — the same build this audit was performed against. No upstream release has superseded it, so every patch below is still current. If you're running this build, the list is complete as written; if you've since moved to something newer, re-verify each patch against the changelog before applying it.

A quick note on file paths: the Pro and free builds may have slightly different directory layouts, but the function names, class methods, and logic paths are identical where these patches apply. If a file path listed below doesn't match your install, search for the function name — the surrounding code will be the same.

I'll follow up with a separate developer reference covering the Bludit 3.22.0 API — hooks, helpers, page objects, and the template layer — all source-verified against this same build. The audit below is about stability. The reference will be about building on top of it.

---

### What Was Found and Fixed

Eight issues surfaced during the review: one concerning, several that could break pages or corrupt data under the right conditions, and a few code-hygiene fixes that cost nothing and prevent edge cases from becoming real problems. I've grouped them by what they affect.

---

### Content Protection

:::danger
**Predictable preview token — information disclosure**

Files: `bl-kernel/functions.php` (function `buildThePage()`), `bl-kernel/boot/init.php` (constant `DB_SITE`)

Bludit's preview mechanism lets you view draft, scheduled, and autosave pages outside the admin panel via a token in the query string: `?preview=<token>`. The token is generated by hashing the page's UUID with a secret key.

The problem: the secret key is the constant `DB_SITE`, which resolves to `PATH_CONTENT . 'databases/site.php'` — a file path that's identical across every default Bludit installation. It's not a secret. Anyone who knows or guesses your site's directory structure can compute valid preview tokens for any page whose UUID they can discover (UUIDs appear in sitemaps, RSS feeds, and the API).

An unauthenticated visitor who constructs the right `?preview=` URL can read draft content, scheduled posts that haven't been published yet, and autosaves — all content that was explicitly marked private.

**Fix:**  Replace `DB_SITE` with a per-installation random salt stored in the site configuration that's never exposed through any API or error message.

```php
// bl-kernel/functions.php — buildThePage()
// Before:
hash_hmac('sha256', $page->uuid(), DB_SITE)

// After:
hash_hmac('sha256', $page->uuid(), $site->previewSalt())
```

The `previewSalt` value is generated once at installation and stored alongside the site's other configuration. It never appears in HTML output, API responses, or error messages. An attacker who knows the page UUID can't compute the token without also knowing this value.

**Status:**  The Bludit developer accepted this finding and has <a href="https://github.com/bludit/bludit/pull/1712">merged a fix</a> that will ship in an upcoming release. Once that release is available, this patch won't be necessary — the upstream code will handle it correctly. Until then, the manual fix above covers the gap.
:::

:::warning
**Admin quick search leaks draft titles between users**

File: `bl-kernel/ajax/clippy.php`

The dashboard quick-search endpoint (`clippy.php`) scans all pages — including drafts, autosaves, and scheduled posts — and returns titles and types to populate the search dropdown. It doesn't filter by user role.

A user logged in as an `author` (the restricted role, meant to only manage their own content) can see the titles of drafts owned by other users simply by typing matching terms into the quick-search box. The content itself isn't exposed — just the title — but draft titles are often descriptive and may reveal upcoming content, internal notes, or unpublished announcements.

**Fix:**  Add a role check that mirrors the content controller's permission logic. In the loop that builds search results, add:

```php
// bl-kernel/ajax/clippy.php — inside the results loop
if (checkRole(array('author'), false) && $page->username() !== $login->username()) {
    continue;
}
```

Authors only see their own content in quick-search results. Administrators and editors see everything, which is the expected behavior for those roles.
:::

---

### Request Integrity

:::warning
**Broken `<title>` tag on non-existent category and tag pages**

File: `bl-kernel/helpers/theme.class.php` — method `metaTagTitle()`

When a visitor requests a tag or category URL that doesn't exist — `/tag/nonexistent` or `/category/void` — Bludit attempts to instantiate a `Tag` or `Category` object. The constructor throws an exception when the key isn't found. The `catch` block that handles this doesn't assign a fallback value to the `$format` variable, which remains uninitialized.

The code then passes `$format` directly to `Text::replace()`, triggering a PHP **Undefined variable**  warning and producing an empty `<title>` tag. If `display_errors` is on, the warning itself appears in the page output — a bad look and a potential information leak about your server path.

**Fix:**  Assign a fallback in the catch block:

```php
// bl-kernel/helpers/theme.class.php — metaTagTitle()
} catch (Exception $e) {
    $format = $site->titleFormatHomepage();
}
```

Non-existent tag and category pages now get a proper `<title>` tag using the site's homepage title format instead of an empty string.
:::

:::warning
**Missing argument in scheduler's `afterPageCreate` hook**

File: `bl-kernel/boot/rules/69.pages.php` (scheduler block) — compare with `bl-kernel/functions.php` (`createPage()`) for correct usage

The scheduler auto-publishes scheduled pages on a cron beat and then fires the `afterPageCreate` hook so plugins can react — re-indexing content, sending notifications, updating caches. The problem: it fires the hook without any arguments.

When a page is created manually through the admin panel, the same hook receives an array containing the page key so plugins know exactly which page was created. The scheduler gives them nothing. Plugins that depend on the key will silently do nothing or throw errors, and the administrator won't know unless they're watching logs.

**Fix:**  Collect newly published page keys during the scheduler loop and pass them to the hook:

```php
// bl-kernel/boot/rules/69.pages.php — inside the scheduler loop
Theme::plugins('afterPageCreate', array($key));
```
:::

<!-- pagebreak -->

### Data Safety

:::warning
**Database read without file lock — race condition**

File: `bl-kernel/abstract/dbjson.class.php` — constructor

Bludit stores content as JSON files on disk. When a page is saved, `save()` acquires an exclusive lock (`LOCK_EX`) before writing. When a page is read — which happens on every request — the database constructor reads the file with `file()` and no lock at all.

Under concurrent traffic, a read can begin while a write is mid-flight, producing a truncated or corrupted JSON document. The site breaks until the next successful write restores the file. Rare, but possible on a busy site where multiple visitors trigger saves (comments, page edits, scheduler events) while others are reading.

**Fix:**  Acquire a shared lock before reading:

```php
// bl-kernel/abstract/dbjson.class.php — __construct()
$fp = fopen($file, 'r');
flock($fp, LOCK_SH);
$lines = file($file);
fclose($fp);
```

A shared lock allows multiple concurrent reads but blocks writes until all readers finish. The write lock (`LOCK_EX`) blocks both reads and writes until the write completes. This is filesystem concurrency 101 — the same pattern you'd use in any flat-file application.

**Developer's response:**  The Bludit developer classified this as a robustness edge case rather than a security issue — no attacker-controlled trigger, no confidentiality or authorization impact. I understand that reasoning. A corrupted JSON file isn't the same as an exposed password. I applied the patch anyway because I'd rather not be the administrator who discovers this edge case the hard way on a site with active comments and scheduled posts. If you maintain a quieter install, this one may not be urgent. If your site sees concurrent writes, it's cheap insurance.
:::

---

### Code Hygiene

These are low-severity issues that won't bring down the site but fix edge cases that could produce confusing behavior or mask real problems. I applied them because they cost nothing and eliminate noise from error logs.

:::info
**Reading time inflates word count from HTML entities**

File: `bl-kernel/pagex.class.php` — method `readingTime()`

`Page::readingTime()` calls `$this->content(true)`, which returns sanitized HTML with entities encoded (`&` becomes `&`). The subsequent `strip_tags()` removes the HTML tags but leaves the entities intact. `str_word_count()` counts `&` as a word. A page with heavy formatting or special characters displays a reading time significantly higher than reality — a minor annoyance, but it undermines the feature's purpose.

**Fix:**  Use unsanitized content for counting, then strip any remaining Markdown:

```php
// bl-kernel/pagex.class.php — readingTime()
$text = $this->content(false); // raw, no entity encoding
$text = strip_tags($text);
```
:::

:::info
**Undefined index in `Plugin::getValue()` when a field isn't declared**

File: `bl-kernel/abstract/plugin.class.php` — method `getValue()`

When `getValue()` looks for a key that's missing from both the plugin's stored data and its declared `dbFields`, the fallback `return $this->dbFields[$field]` doesn't check `isset()` first. Result: a PHP notice in the log. Not visible to visitors unless `display_errors` is on, but log noise hides real problems.

**Fix:**  One `isset()` check:

```php
// bl-kernel/abstract/plugin.class.php — getValue()
if (isset($this->dbFields[$field])) {
    return $this->dbFields[$field];
}
return null;
```
:::

:::info
**API image endpoint accepts files without MIME type verification**

File: `bl-plugins/api/plugin.php` — method `uploadImage()`

The API's image upload handler moves the uploaded file to a temp directory and passes it to `transformImage()`, which checks only the file extension. While GD — the image processing library — usually refuses to process malformed data and the temp file is cleaned up either way, a file with a `.jpg` extension containing non-image payload is accepted further into the upload pipeline than it should be. The practical risk is low, but defense-in-depth says: validate before you move.

**Fix:**  Check the MIME type with `finfo_file()` before accepting the upload into the temp directory.
:::

---

### The Critical Caveat

Every patch described above is a **manual modification to the core Bludit files**. If you apply these changes to your own Bludit installation, they will be overwritten the moment you update to a new version — whether that's a patch release from the developer or a fresh download of a newer build.

These are not plugins. They are not configuration changes. They are direct edits to core files. If you adopt them, document them. Keep a patch file or a version-controlled fork so you can re-apply them after an update. Better yet: if a finding matters to you, ask the developer to merge the fix upstream so the next release includes it for everyone.

I report these findings because transparency makes the ecosystem better, not because I want anyone running a manually-patched fork they're afraid to update. My patches are applied to my build. Yours should only be applied if you understand the code you're changing and have a plan for maintaining it.

---

### Disclosure Timeline

* **2026-05-10:**  Full source review of Bludit Pro 3.22.0 completed. Critical findings identified, documented, and reported to the developer via GitHub.
* **2026-05-10 – 2026-05-15:**  Patches applied to my copy of BrownBear build and tested.
* **2026-05-15:**  Patches running in production on all live Bludit sites.
* **As of publication:**  The patches described here represent my current production configuration. They will be revisited and re-applied as needed after any upstream update. The predictable preview token fix has been merged upstream and will ship in an upcoming release.
