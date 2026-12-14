---
title: "PHP Defense in Depth After PHP2Shell"
date: "2026-11-10 01:55:55"
summary: "What an engine-level PHP bug teaches about hardening: the settings that matter when the attacker is already executing machine code inside your worker."
category: "security"
tags: [php,security,hardening,ai]
audit:
    summary: "This guide recaps the PHP2Shell engine-level vulnerabilities and lays out defense-in-depth PHP hardening: what contains an engine bug's blast radius, what shrinks its trigger surface, and which stopgap measures buy time between disclosure and patch."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "Applies to PHP 8.2 and newer running under PHP-FPM on Debian-based systems. `fatal_error_backtraces` is PHP 8.5+; `max_multipart_body_parts` is present in 8.5.12 and resolves to `max_input_vars` + `max_file_uploads` when left unset. The per-site pool pattern and `disable_functions` list follow the conventions in the [WordPress on Nginx](/installing-wordpress-on-nginx/) guide. The nginx-level `open_basedir` technique assumes PHP-FPM behind nginx with FastCGI. The stopgap measures in the gap section are temporary and should be reverted after patching."
    updates:
    - date: "2026-12-14"
      text: "kbeezie.com moved to a static Next.js export. This article documents the previous stack and remains accurate as a guide; it no longer describes this site's own infrastructure."
    - date: "2026-11-10"
      text: "Initial publication — defense-in-depth recap following PHP2Shell (CVE-2026-109618 / CVE-2026-109619). Covers the engine-level exploitation path and why `disable_functions` and `open_basedir` don't stop it, per-site FPM pool isolation as the primary containment layer, nginx-level per-request `open_basedir`, permanent request-shape and feature-surface hardening, pre-patch stopgap measures with tradeoffs, the patched 8.5.12 soft/hard memory-limit behavior, distribution backport caveats, and the Cloudflare WAF plus cloud-firewall perimeter. Cross-linked to WordPress on Nginx, Securing Nginx and PHP, Cloudflare Edge Configuration, and Blocking Direct-to-Origin Access with a Cloud Firewall."
---

On October 20, 2026, details of two PHP engine vulnerabilities leaked a day ahead of their coordinated release. The next day the PHP project shipped emergency patches, and by October 26 both flaws sat in CISA's Known Exploited Vulnerabilities catalog with active exploitation confirmed. The name that stuck — PHP2Shell — is the honest summary: a memory-corruption path that turns a web request into remote code execution, no vulnerable plugin or sloppy application code required.

This one deserves a calm look after the fact. Not because the panic was unwarranted — it wasn't — but because the event exposed a gap in how most of us think about PHP hardening. I had already disabled shell execution functions and isolated every site to its own FPM pool before the patch reached my servers. I want to be precise about what that bought me, what it didn't, and what I've kept in place since.

---

### Why this bug was different

Most PHP security stories are application bugs — a WordPress plugin, a template engine, an editor extension. This one lived in PHP itself, in the engine's error handling. [CVE-2026-109618](https://nvd.nist.gov/vuln/detail/CVE-2026-109618) works like this: when PHP hits its memory limit mid-request, it uses `longjmp()` to bail out of whatever it was doing. If that bailout lands while request data is only half-initialized, the half-built structure is later treated as valid, and a carefully shaped request can turn that into code execution. [CVE-2026-109619](https://nvd.nist.gov/vuln/detail/CVE-2026-109619) is the sibling flaw: fatal-error handling leaves request-owned global state pointing at freed memory, and the next request on the same worker reads or branches on it.

Both scored 9.2 under CVSS v4. Every PHP version since 5.4 is affected. Every SAPI is affected — PHP-FPM, `mod_php`, `php-cgi`, FrankenPHP, LiteSpeed. The vendor flagged `mod_php` as the highest risk because the exploit can fire before any application code runs. Patched releases are **8.2.35, 8.3.36, 8.4.27, and 8.5.12**.

The leak timing is why sites went dark. Technical details circulated a full day before the fix, researchers had demonstrated unauthenticated remote code execution against WordPress, Drupal, and Joomla, and major European government portals, universities, and forums took themselves offline rather than gamble on the window between leak and patch. For once, taking a site down was the defensible move.

---

### What disable_functions doesn't do

Let me be direct, because this was my first assumption too: `disable_functions` would not have stopped PHP2Shell. Neither would `open_basedir`.

`disable_functions` gates what PHP scripts can call. It works at the function-dispatch layer — a script asks for `system()`, PHP checks the list, and refuses. PHP2Shell corrupts memory and hijacks control flow below that layer. Once the attacker owns the instruction pointer, they are executing machine code, and machine code calls the `execve` syscall directly. It never asks PHP for permission. `open_basedir` has the same limitation: it's enforced inside PHP's file functions, and memory corruption bypasses those functions entirely.

That is not an argument against either setting. It's an argument for matching the tool to the threat. There are two distinct threat classes here:

* **Application-level RCE** — an uploaded web shell, a template-injection flaw, a plugin that lets someone run `system()`. These go through normal PHP dispatch, and `disable_functions` is the difference between a working shell and an inert one.
* **Engine-level RCE** — PHP2Shell. The attacker is already past PHP's function table. No INI setting that gates functions can help, because no PHP function is involved.

I had disabled shell execution functions before the patch, and I've kept them disabled. They protect against the first class of bug. They were never going to protect against the second. Knowing which class you're defending against is the entire point of this article.

---

### The layer that actually mattered: per-site workers

The RCE executes with the privileges of the PHP worker process. That one fact determines the blast radius more than any INI directive. If every site on a server shares one `www-data` pool, then one site's compromise is every site's compromise — the attacker can read every `wp-config.php`, every database credential, every upload directory.

If each site runs its own FPM pool under its own system user, the attacker lands inside a single site's sandbox. They can deface that site, read that site's database credentials, and write to that site's directories. They cannot reach the next site over without a second privilege escalation, because the OS never gave their user permission to. That's containment — not prevention, but the difference between an incident and a catastrophe.

```ini
; /etc/php/8.5/fpm/pool.d/example.com.conf
[example.com]
user = exampleuser
group = examplegroup

listen = /run/php/php8.5-fpm-example.sock
listen.owner = www-data
listen.group = www-data
listen.mode = 0660

pm = ondemand
pm.max_children = 8
pm.process_idle_timeout = 10s
pm.max_requests = 500

; Application-level shell hardening — unchangeable by the app
php_admin_value[disable_functions] = exec,passthru,shell_exec,system,proc_open,popen,pcntl_exec
```

`php_admin_value` matters here: it sets the directive at the pool level where application code and `.user.ini` files cannot override it. The `disable_functions` list covers the common shell-execution paths. That's application-level hardening — it stops an uploaded shell from calling `system()`. It does nothing against engine-level memory corruption.

`open_basedir` is enforced at the nginx layer instead, where it can be carried on every request. In the PHP location block, nginx passes the directive along with each FastCGI call:

```nginx
# Backend nginx — the PHP location block
location ~ \.php$ {
    include php.conf;

    # Lock this request's PHP to the site's own directory tree
    fastcgi_param PHP_ADMIN_VALUE "open_basedir=/home/exampleuser/www/example.com:/tmp";
}
```

Each request carries its own constraint explicitly, so nothing is inherited from a previous request on the same worker. That pairs cleanly with the per-site pool: the worker's OS user can only touch the site's files, and PHP's file functions get the same boundary from the other direction. But be precise about the limit. `open_basedir` is enforced inside PHP's file functions — and engine-level memory corruption bypasses those functions entirely. It's a boundary for well-behaved code, not a wall for a hijacked instruction pointer. Add any system paths the application genuinely needs to the list — `/tmp` is usually required for uploads.

The per-site isolation is set up in the [WordPress on Nginx](/installing-wordpress-on-nginx) guide, and the full pool hardening rationale is in [Securing Nginx and PHP](/securing-nginx-php).

---

### Permanent settings that shrink the surface

Some settings remove entire attack surfaces permanently and cost almost nothing. PHP2Shell's most reliable trigger chain used the session upload-progress unserializer and a nested-array heap amplifier in `$_FILES` parsing. Both have off switches.

```ini
; Request-shape bounds — smallest values your application actually needs
post_max_size = 16M
upload_max_filesize = 12M
max_input_vars = 1000
max_file_uploads = 20
max_input_nesting_level = 32       ; default is 64 — halve it if your forms tolerate it

; Feature surface
session.upload_progress.enabled = Off
fatal_error_backtraces = Off       ; PHP 8.5+
max_multipart_body_parts = 100     ; integer, not boolean — well under the 1500 shipped suggestion
```

What each one does:

* **`post_max_size` and `upload_max_filesize`** — cap the size of any request body and any single upload. PHP's pre-patch guidance pushed these even lower (8M/4M) where uploads weren't needed. Set them to the smallest values your site actually uses, not the defaults.
* **`max_input_vars`, `max_file_uploads`, `max_input_nesting_level`** — bound the shape of incoming data, not just its size. The nesting default is 64; halving it to 32 collapses the deep-nesting amplifier while leaving normal forms untouched. Keep the values your forms actually need.
* **`session.upload_progress.enabled = Off`** — removes the upload-progress unserializer entirely. Boolean directive, so `Off` and `0` are equivalent. The cost is cosmetic: upload progress bars fall back to indeterminate spinners.
* **`fatal_error_backtraces = Off`** — PHP 8.5+ only. Stops fatal errors from storing request-owned backtrace pointers, which was one of the stale-state triggers. Boolean, so `Off` and `0` are equivalent. The cost is less debug detail in fatal error logs; on production, you accept that.
* **`max_multipart_body_parts = 100`** — an integer cap on how many MIME parts a single multipart body may contain, present in 8.5.12. When unset, PHP uses `-1`, which resolves to `max_input_vars` + `max_file_uploads` (1020 with stock defaults); the shipped php.ini suggests 1500. Either way, 100 is far below both and still plenty for normal admin uploads. Raise it only if a form genuinely sends more parts.

None of these settings "fix" PHP2Shell. What they do is shrink the input surface the next engine bug has to work with. A memory-corruption exploit needs a reachable trigger; every trigger you remove is a chain that never gets built.

<!-- pagebreak -->

### The gap between disclosure and patch

The nightmarish scenario is the one everyone just lived through: details leak, the patch isn't out yet, and your server is reachable. If that happens again, there are three stopgap measures that buy time. Treat all of them as temporary — they each cost something real.

**Remove the predictable OOM path.**  CVE-2026-109618 needed PHP's `memory_limit` bailout to fire mid-initialization. Removing the cap removes the trigger:

```ini
; TEMPORARY pre-patch stopgap — revert once you're on 8.2.35/8.3.36/8.4.27/8.5.12
memory_limit = -1
```

The catch: `-1` removes PHP's per-request memory cap, so an unpatched server can now be exhausted to death. Pair it with a cgroup or systemd `MemoryMax=` on the FPM service so the OS is the backstop. Do not substitute `ulimit -v` or `RLIMIT_AS` — those can trigger the same vulnerable allocation-failure path you're trying to remove.

On patched PHP 8.5.12, the fix changed the semantics of `memory_limit` from a hard cap to a soft limit: an over-limit allocation now raises the fatal error at a safe point, and only a separate hard limit terminates the worker outright. Setting `memory_limit = -1` pre-patch was, in effect, manually simulating the safe half of that behavior by removing the unsafe bailout entirely.

**Disable OPcache.**  One of the CVE-2026-109619 triggers lived in OPcache type confusion. `opcache.enable = 0` kills it — at the cost of your bytecode cache, so every request recompiles PHP. That is a meaningful performance hit on a busy site, but it's survivable for the hours between disclosure and patch.

**Recycle every worker.** `pm.max_requests = 1` forces each FPM worker to die after a single request, which limits how long stale state can survive inside a worker. This is a last resort: it destroys throughput under any real load. Use it only when you're being actively targeted and the patch is hours away.

One more thing, because shared-hosting customers are getting mixed signals right now: a version string is not the whole story. Debian and other distributions backport security fixes into their packaged PHP versions, so a host showing `8.5.6` may already carry the patch as `8.5.6-1+deb13u2` or similar. Check your distribution's security tracker or package changelog rather than trusting the bare `php -v` banner. And if you're on a genuinely end-of-life branch — anything before 8.2 — there is no official patch at all. That is not a scenario to harden around; it's a scenario to leave.

---

### The edge layer

Cloudflare shipped seven PHP2Shell rules across both of its managed rulesets on October 21, 2026 — about nine hours before the official advisory, and following the October 20 leak. On the Free plan those rules live in the **Cloudflare Managed Free Ruleset**  and run in Block by default, with no configuration required. On paid plans the same seven rules live in the Cloudflare Managed Ruleset, but they only fire if that ruleset is deployed to the zone and the rules are set to Block — a paid zone with the ruleset in Log mode, or with a skip rule in front of it, is silently unprotected.

Cloudflare also introduced a new WAF capability for this: full transaction detection, which correlates the request with the origin's response before the visitor sees anything. A response-phase rule can replace a matching origin response with a block page, and it runs on every plan, Free included. That matters here because a request-only signature can't always distinguish an exploit from a large legitimate upload.

If you're on Free and open Security → WAF → Managed rules, you won't see the individual rules — you'll see an upgrade banner instead. Don't read that as the rules being absent. The banner's wording — "Free customers are receiving protection from the Cloudflare Free Managed Ruleset" — is the confirmation that the ruleset is live on your zone. Rule visibility is a paid feature; the protection itself is not.

One documented blind spot: the WAF coverage assumes PHP's default `session.upload_progress.name`. If you've renamed that field, the rule doesn't match. If you've disabled upload progress entirely — as the settings earlier in this article do — you've removed the trigger at the source, which is stronger than any edge signature. The official details are in [Cloudflare's blog post](https://blog.cloudflare.com/php-vulnerabilities-waf-protection). If you're running the transparent proxy configuration from the [Cloudflare Edge Configuration](/cloudflare-edge-configuration/) guide, this all works without touching anything.

There's a second perimeter layer worth naming: the origin only accepts traffic from Cloudflare. The cloud firewall allows Cloudflare's published IP ranges, your own administrative IPs, and the Tailscale network — everything else is dropped before it reaches nginx. For an engine-level bug this matters because it removes the direct-to-origin bypass. A WAF signature only helps if the traffic passes through the WAF; an attacker who finds the origin IP and probes it directly skips those signatures entirely. The firewall makes that probe die at the network layer instead of at the PHP worker. The setup is documented in [Blocking Direct-to-Origin Access with a Cloud Firewall](/blocking-direct-to-origin-access-with-a-cloud-firewall/).

There's also a cheap nginx-side filter for sites that never accept uploads. If a site has no upload form, no multipart request has any business reaching PHP:

```nginx
# For a site that never accepts uploads — stop multipart before PHP sees it
location / {
    if ($http_content_type ~* "^multipart/form-data") {
        return 403;
    }

    try_files $uri $uri/ /index.php$is_args$args;
}
```

The usual "if is evil" warning doesn't apply here: `return` inside `if` is one of the two directives that are safe there. This block kills the entire multipart attack surface at the proxy, before a single byte reaches the FPM worker. Don't add it to a site that accepts media uploads through the admin panel — WordPress uploads are multipart requests.

---

### Honest limits

Nothing in this article is a substitute for patching. PHP2Shell was fixed by the PHP project, and the only complete remediation is the update. Everything above is delay-and-contain: it narrows the trigger surface, contains the blast radius, and buys hours when the patch isn't in your hands yet. If you are unpatched today, none of this makes you safe. Go update.

The lasting lesson isn't any single directive. It's that hardening happens in layers, and each layer has a specific job. The patch fixes the bug. Per-site pools contain the damage. Input bounds shrink the target. The edge layer buys time. And a patching routine — automated, boring, uneventful — is what turns a week-long fire drill into an hour of maintenance. That routine is the only layer that would have made last month boring. Boring is the goal.
