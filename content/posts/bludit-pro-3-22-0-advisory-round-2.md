---
title: "Bludit Pro 3.22.0: Advisory Round 2"
date: "2026-11-24 11:22:26"
summary: "Seven CVEs against Bludit 3.22.0, still no upstream fix, and a verification pass that caught an AI-generated patch manifest claiming changes that weren't in the source. The Round 2 patch set, applied and checked."
category: "security"
tags: [bludit,security,hardening]
audit:
    summary: "This transparency report documents the second production patch round applied to the BrownBear build of Bludit Pro 3.22.0, covering seven CVEs disclosed between March and November 2026. Every patch was verified against source rather than the AI-generated summary that prompted the round, and that Verification caught three errors in the AI-generated summary: 93364 was mischaracterized as a media AJAX issue, the claimed ajaxRequirePageOwnership() helper does not exist, and three CVEs were marked patched with no corresponding source change."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Bludit"
      value: "Pro 3.22.0 (BrownBear Build)"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "This round covered page deletion and mass-assignment authorization (pages.class.php), session role integrity (login.class.php), filesystem traversal defense (filesystem.class.php), and the admin AJAX surface (logo-upload, logo-remove, clippy, save-as-draft, content-get-list, list-images, delete-image). Backend theme rendering, third-party plugin internals, and the install/upgrade process remain outside scope, as in the first audit."
    updates:
    - date: "2026-12-14"
      text: "kbeezie.com moved to a static Next.js export. This article documents the previous stack and remains accurate as a guide; it no longer describes this site's own infrastructure."
    - date: "2026-11-24"
      text: "Round 2 published — seven CVEs documented and patched across nine files: CVE-2026-107190 (path traversal in page deletion), CVE-2026-82038 (stale session role), CVE-2026-93364 (mass assignment via Pages::edit), CVE-2026-82037 (missing authorization on logo AJAX), CVE-2026-95153 (information disclosure via clippy/save-as-draft), CVE-2026-93365 (draft and scheduled post disclosure), and CVE-2026-93366 (authorization bypass via list-images/delete-image). Verification caught three manifest errors: 93364 was mischaracterized as a media AJAX issue, the claimed ajaxRequirePageOwnership() helper does not exist, and three CVEs were marked patched with no corresponding source change. Cross-linked to the original production stability audit, the AI stance essay, and the CLI audit workflow."
    - date: "2026-05-22"
      text: "Initial production stability audit published — eight patches covering preview token exposure, taxonomy title handling, scheduler hook arguments, database read locking, quick-search role filtering, reading-time inflation, plugin index handling, and API image MIME verification. Cross-referenced by this round as the baseline fork state."
---

Between March and November 2026, seven CVEs landed against Bludit 3.22.0, which is the same BrownBear build I audited back in May. Upstream still hasn't shipped anything newer, so the fork I patched in the first pass needed a second round. This is the record of that round — what the advisories actually say, what I changed, and what the verification pass caught before any of it went into production.

This is a sequel to [the original production stability audit](/bludit-pro-3-22-0-production-patches), and it works from the same ground rules: these are direct edits to core files, they'll be overwritten by any future update, and they're only worth applying if you're prepared to maintain them yourself. The caveat hasn't softened. If anything, a year's worth of sitting on this fork has made it firmer.

**Status as of late November 2026:**  Bludit Pro remains at 3.22.0 (BrownBear, released May 10, 2026). None of the seven CVEs below has an upstream fix at the time of writing. Every patch described here is in my production build, and every one of them was verified against the source, not against a summary of it.

### What started this round

I began the same way I began the first audit, with an AI-assisted pass over the advisory list. The summary it produced looked complete — real CVE IDs, plausible file paths, confident descriptions — but it was wrong in three places that would have mattered. The mass-assignment CVE was described as a media AJAX authorization problem, and the proposed fix wouldn't have touched the code where the actual flaw lives. A shared ownership helper was listed as existing in `functions.php`, and it doesn't — not there, not anywhere else in the codebase. And three CVEs were marked patched that had no corresponding change in the files when I went looking for them.

None of that is a knock against the tool. It's a property of the genre: these summaries read like a record of work done even when they're really a plan for work not yet started. The only thing that told the two apart was reading the source, so that's what I did before applying any of it. Same rule as everywhere else on this site — the model suggests, I decide, and the code gets the final word.

<!-- pagebreak -->

### The patches

Seven CVEs across nine files. The two High-severity findings come first, then the Mediums. The descriptions below come from the CVE records, not from the manifest — in a few cases the two differ in ways that matter.

:::danger
**CVE-2026-107190 — Path traversal in page deletion (High, 7.0)**

Files: `bl-kernel/pages.class.php` (`delete()`, `add()`, `edit()`), `bl-kernel/helpers/filesystem.class.php` (`deleteRecursive()`)

An authenticated Author could set their own page's UUID to contain `..` and path separators. The value was persisted without validation, then joined into the delete paths, so deleting the page could remove arbitrary files and directories — including admin pages, which takes the site down. Vendor contact attempts went unanswered, and the CVE is confirmed in 3.22.0.

**Fix — three layers.**  First, `delete()` rejects any key that isn't a plain slug path:

```php
if (!preg_match('#^[a-zA-Z0-9_\-]+(/[a-zA-Z0-9_\-]+)*$#', $key)) {
    Log::set(__METHOD__ . LOG_SEP . 'Invalid page key rejected. Key: ' . $key);
    return false;
}
```

Second, the UUID is no longer client-controllable. `add()` always generates it server-side, and `edit()` keeps the stored value immutable:

```php
// In add(): always system-generated
$row['uuid'] = $this->generateUUID();

// In edit(): immutable, taken from the existing row
$row['uuid'] = $this->db[$key]['uuid'];
```

Third, `deleteRecursive()` rejects traversal outright as a defense-in-depth layer, so even a path that reaches it can't climb the tree:

```php
if (strpos($source, '..') !== false) {
    Log::set('deleteRecursive rejected (path traversal): ' . $source, LOG_TYPE_ERROR);
    return false;
}
```
:::

:::danger
**CVE-2026-82038 — Stale session role after demotion (High, 7.4)**

File: `bl-kernel/login.class.php` (`isLogged()`)

A session issued while an account held administrator privileges would keep authorizing admin actions after the account was demoted, because `isLogged()` confirmed the user still existed but never re-read their role. The session value from login time stayed in place, which is how a demoted admin goes on creating new admin accounts.

**Fix:**  re-read the persisted role on every `isLogged()` check and re-sync the session when it differs. The fallback is `author`, the least-privileged role, so a missing value fails closed:

```php
$storedRole = isset($userDB['role']) ? $userDB['role'] : 'author';
if (Session::get('role') !== $storedRole) {
    Session::set('role', $storedRole);
    Log::set(__METHOD__ . LOG_SEP . 'Role changed on disk, session re-synced. Username: ' . $username);
}
```
:::

:::warning
**CVE-2026-93364 — Mass assignment in Pages::edit() (Medium, 5.3)**

File: `bl-kernel/pages.class.php` (`edit()`, `add()`)

An Author could inject reserved fields like `type` and `username` into a save request, and `edit()` would accept them, because it iterates every field in `dbFields` without per-field authorization. The result is that an Author could convert pages to static navigation entries or transfer ownership to another account. This is the CVE the manifest got wrong — it described a media AJAX issue and proposed a fix that wouldn't have touched this code path at all.

**Fix:**  a model-layer filter strips privileged types and username for non-admin callers. On create, the caller always owns the page; on edit, ownership is immutable:

```php
protected $privilegedTypes = array('static', 'sticky');

private function filterReservedFields($args, $isNewPage = false)
{
    global $login;

    if (isset($login) && is_object($login) && $login->isLogged() && $login->role() !== 'admin') {
        if (isset($args['type']) && in_array($args['type'], $this->privilegedTypes, true)) {
            unset($args['type']);
        }

        if ($isNewPage) {
            $args['username'] = $login->username();
        } else {
            unset($args['username']);
        }
    }

    return $args;
}
```

The same guard covers parent inheritance. A non-admin creating a child page under a static or sticky parent can't inherit the privileged type through the `$row['type'] = $this->db[$parent]['type']` path, which is an edge case that exists in both `add()` and `edit()`, and both are patched.
:::

:::warning
**CVE-2026-82037 — Missing authorization on logo AJAX (Medium, 5.3)**

Files: `bl-kernel/ajax/logo-upload.php`, `bl-kernel/ajax/logo-remove.php`

The logo endpoints accepted requests from any authenticated user, so an Author or Editor could replace the site logo or delete it. Site branding is administrator-only, and there's no good reason for it to be a per-role operation.

**Fix:**  a gate before any file logic. Both files get the same three-condition check — the login object exists, the user is logged in, and the role is admin — and `ajaxResponse()` stops execution on failure:

```php
global $login;
if (!is_object($login) || !$login->isLogged() || $login->role() !== 'admin') {
    ajaxResponse(1, 'You do not have permission to perform this action.');
}
```
:::

:::warning
**CVE-2026-95153 — Information disclosure via clippy / save-as-draft (Medium)**

Files: `bl-kernel/ajax/clippy.php`, `bl-kernel/ajax/save-as-draft.php`

The advisory names both endpoints. In practice, `clippy.php` was already safe — the first audit added the role filter, and its response only ever returned `id`, `text`, and `type`, never content. `save-as-draft.php` was the real gap: it resolved a page by UUID and let a caller edit it without checking who owned it.

**Fix:**  an ownership gate between the UUID lookup and the create/edit branch:

```php
$pageKey = $pages->getByUUID($uuid);

if (!empty($pageKey)) {
    if (checkRole(array('author','editor'), false)) {
        if (!isset($pages->db[$pageKey]['username']) || $pages->db[$pageKey]['username'] !== $login->username()) {
            ajaxResponse(1, 'You do not have permission to perform this action.');
        }
    }
}
```
:::

:::warning
**CVE-2026-93365 — Draft and scheduled post disclosure (Medium)**

File: `bl-kernel/ajax/content-get-list.php`

An Author or Editor could pass `draft=true` to the content list endpoint and receive the full content of private drafts and scheduled posts belonging to other users, including administrators. The endpoint built the list from every page matching the type filter and returned `json(true)` — full content — without any ownership check.

**Fix:**  filter non-admin results to the caller's own pages before the page object is built:

```php
foreach ($pagesKey as $pageKey) {
    if (checkRole(array('author','editor'), false)) {
        if (isset($pages->db[$pageKey]['username']) && $pages->db[$pageKey]['username'] !== $login->username()) {
            continue;
        }
    }

    // ... page build and match ...
}
```
:::

:::warning
**CVE-2026-93366 — Authorization bypass via list-images / delete-image (Medium, 5.3)**

Files: `bl-kernel/ajax/list-images.php`, `bl-kernel/ajax/delete-image.php`

An Author could enumerate page UUIDs through the content list, then pass another user's UUID to the media endpoints to list or delete their files. The endpoints checked that the UUID didn't contain path separators, but never checked who owned the page.

**Fix:**  resolve the UUID to an owner and enforce the role check before any file operation. Both files carry the same pattern:

```php
$ownerKey = $pages->getByUUID($uuid);
if (empty($ownerKey)) {
    ajaxResponse(1, 'Page not found.');
}
if (checkRole(array('author','editor'), false)) {
    if (!isset($pages->db[$ownerKey]['username']) || $pages->db[$ownerKey]['username'] !== $login->username()) {
        ajaxResponse(1, 'You do not have permission to perform this action.');
    }
}
```

The manifest proposed a shared helper — `ajaxRequirePageOwnership()` — that doesn't exist anywhere in the codebase. I implemented the same guarantees inline in each file instead. For a fork maintained by hand, that's the better trade: the logic is visible at every call site, and there's no helper to drift or forget to include.
:::

**Files changed across the round:** `pages.class.php`, `login.class.php`, `filesystem.class.php`, `logo-upload.php`, `logo-remove.php`, `clippy.php` (verified, no change needed), `save-as-draft.php`, `content-get-list.php`, `list-images.php`, `delete-image.php`. Every file was checked with `php -l` after patching, and the admin panel was smoke-tested through create, edit, upload, delete, and logo change.

<!-- pagebreak -->

### How exposed this actually was

I want to be straight about how much of this mattered on a site like this one, because the severity labels overstate it. Every CVE in this round except the path traversal needs a second, lower-privileged account — an Author or an Editor — to exploit. I run single-admin, behind Cloudflare, with the API plugin disabled, so there's no second account to abuse. The stale-role flaw only matters if I demote someone who was once an admin. The logo flaw only matters if an Author exists to call the endpoint.

For a single-admin install, most of this round is future-proofing rather than emergency repair. The path traversal is the exception, and it's the one patch I'd have wanted even with no other users, because the failure mode is arbitrary file deletion, and defense in depth shouldn't wait for a second account to exist before it gets applied.

If you run the same shape of install — one admin, no Author or Editor accounts — your practical exposure to six of these seven was near zero before the patch. The reason to apply them anyway is that the day you do add a user, you don't want to be trying to remember whether you skipped a round.

### Upstream

3.22.0 released on May 10, 2026. Six months and seven CVEs later, it's still the latest stable. The path traversal was public in March and sat without a fix through the entire lifespan of the first audit article. Some of the advisory records note that vendor contact attempts went unanswered, which lines up with what the project has been signaling — work is moving toward 4.0.0-beta, and the 3.x line looks like maintenance limbo.

I'm not going to moralize about a small open-source project. I knew when I applied the first round that patching core meant becoming the maintainer of my own fork, and this round is what that looks like in practice. If upstream ships 3.23 or 4.0 with real fixes, I'll re-verify these against the changelog and re-apply only what still needs it. If I ever add a second user account, I'm the one responsible for these patches holding.

### The loop held

The part of this round worth writing down isn't the patches — they're ordinary access-control fixes. It's that the AI-generated summary I was working from read like a record of work done when it was really a plan for work not yet started, and the only thing standing between that and production was a re-read of the actual source. That's the argument from [the AI stance essay](/where-i-let-ai-help-and-where-i-dont), demonstrated on my own server.

The same loop produced the patches in the first place. The [CLI audit workflow](/auditing-code-command-line-llm) is built for exactly this — a read-only pass that flags, and a human pass that verifies. What this round adds to that story is a concrete failure mode worth remembering: not a hallucinated CVE, but a real CVE with a wrong fix description and a summary table that claimed work that hadn't been done. The danger isn't that an AI invents security issues. It's that it produces something plausible enough to ship without a second look.

None of this went to production until the file said so. That's the standard, and it's the only one that scales to the next round, whenever the next round comes.
