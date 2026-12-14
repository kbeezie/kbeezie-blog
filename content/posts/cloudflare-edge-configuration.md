---
title: "Cloudflare as a Transparent Proxy: Zero-Interference Edge Configuration"
date: "2026-05-29 03:25:50"
summary: "Every Cloudflare toggle you should turn off, and the origin hardening that must be in place first. Full (Strict) SSL, no content modification, no header injection — a configuration where your VPS owns every security decision and Cloudflare provides the network."
category: "security"
tags: [nginx,security,performance,ssl,cloudflare]
audit:
    summary: "This guide documents a transparent-proxy Cloudflare configuration where the origin owns all security policy. Every Cloudflare toggle is mapped to the origin configuration that replaces it."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "The Cloudflare dashboard settings described here are current as of publication. Cloudflare occasionally reorganizes the dashboard layout and renames features; the underlying concepts (Full Strict SSL, HSTS, Auto Minify, Rocket Loader, etc.) remain the same. The origin hardening checklist assumes nginx 1.26+ and PHP-FPM 8.2+ but core logic applies broadly."
    updates:
    - date: "2026-11-25"
      text: "Split the single managed-challenge rule into two rules — a Block rule for never-legitimate paths (webshell filenames, `.env`, `.git`, actuator endpoints, `server-status`, sensitive extensions, compressed WordPress PHP paths) and a narrowed Managed Challenge rule for human-possible paths only (`wp-login.php`, `wp-admin`, `admin`). Added `xmlrpc.php`, `readme.html`, and `license.txt` to the block rule. Documented the rule order: skip, block, challenge. Renamed stale snippet references (`wp_security.conf` → `wp.conf`, `bludit_security.conf` → `bludit.conf`)."
    - date: "2026-05-28"
      text: "Initial publication — Cloudflare transparent proxy configuration guide covering the dashboard settings checklist, trusted IP whitelist and managed challenge custom WAF rules, origin hardening prerequisites mapped to existing kbeezie guides, troubleshooting decision tree, and pre-flight validation commands. Cross-linked to Cloudflare Real IP, fail2ban, Let's Encrypt, Securing Nginx and PHP, WordPress installation, Bludit installation, WP-CLI, Preventing Search Overload, and WebP guides."
---

I use Cloudflare on most domain I run. But I don't let it make decisions for me. No content rewriting, no header injection, no protocol choices made on my behalf. Cloudflare is a DNS-driven CDN and a DDoS shield. The origin server — my VPS, my nginx config, my Let's Encrypt certificates — owns every security policy.

This isn't a philosophical stance. It's practical. When Cloudflare modifies your content or injects headers, you now have two places to debug when something breaks. When the origin is the single source of truth, there's exactly one place to look.

**What you need first**

* A VPS running nginx with valid Let's Encrypt certificates on every domain
* SSL/TLS already working at the origin (you can `curl --resolve` your domains from the server and get a clean HTTPS response)
* Cloudflare proxying enabled (orange cloud) on your DNS records — this guide assumes traffic is already flowing through Cloudflare

If you haven't set up real visitor IP restoration yet, start with [Restoring Real Visitor IPs with Cloudflare and Nginx](/cloudflare-real-ip-nginx/). Every security feature covered here — rate limiting, fail2ban, access logs — depends on seeing the actual client address, not Cloudflare's proxy IPs.

---

### The dashboard checklist: what to turn off

Cloudflare's dashboard has a lot of toggles. Most of them exist to compensate for origins that aren't pulling their own weight. If your origin is correctly configured — and the next section covers exactly what that means — you can turn nearly all of them off.

**SSL/TLS**

:::cardgrid
:::card
**SSL/TLS Encryption Mode: Full (Strict)**

Cloudflare validates the origin certificate. Flexible or non-Strict Full would accept any cert — including self-signed — defeating the purpose of having valid Let's Encrypt certificates on the origin.
:::
:::card
**Minimum TLS Version: 1.2**

TLS 1.0 and 1.1 are deprecated, insecure, and cap SSL Labs grades at B. Setting 1.2 as the floor allows modern clients to negotiate up to 1.3 while still accommodating the vanishingly small number of legitimate 1.2-only clients.
:::
:::

**Edge Certificates**

:::cardgrid
:::card
**HTTP Strict Transport Security: Off**

The origin nginx server sends its own HSTS header. If Cloudflare also sends one, browsers receive duplicate headers. If max-age values differ between the two, the weaker one pollutes the policy. One authority, one header.
:::
:::

**SSL/TLS → Edge Certificates**  also has Opportunistic Encryption and Automatic HTTPS Rewrites. Turn both off — the origin handles redirects and encryption. More on that in the hardening checklist.

**Speed → Optimization**

:::cardgrid
:::card
**Auto Minify (CSS/JS/HTML): Off**

Origin handles compression via gzip. Edge rewriting introduces bugs, breaks inline scripts, and makes debugging impossible — your minified file at the edge won't match what your server actually served.
:::
:::card
**Rocket Loader: Off**

Injects JavaScript to alter script loading behavior. Interferes with theme and plugin asset loading. Not needed when the origin serves optimized assets with sensible `Cache-Control` headers.
:::
:::card
**Polish (Image Optimization): Off**

Origin serves pre-optimized images. Edge recompression degrades quality and strips metadata you may have intentionally preserved. If you want WebP or AVIF, generate them at the origin — don't let Cloudflare guess.
:::
:::card
**Mirage (Mobile Image Optimization): Off**

Same rationale as Polish. Origin is the authority on image delivery. For serving next-gen formats with content negotiation, see the [WebP guide](/serving-webp-without-a-wordpress-plugin-nginx-cli/).
:::
:::

**SSL/TLS → Edge Certificates**

:::cardgrid
:::card
**Always Use HTTPS: Off**

The origin nginx server has an HTTP catch-all block that 301-redirects every request to HTTPS. Enabling this at Cloudflare adds a redundant second redirect hop and masks misconfigurations that should be fixed at the origin.
:::
:::card
**Automatic HTTPS Rewrites: Off**

This scans HTML at the edge and rewrites `http://` URLs to `https://`. If a WordPress post has a hardcoded `http://` image, you want to find and fix it at the source, not have Cloudflare silently paper over it. The origin's redirects and HSTS already handle transport.
:::
:::

**Security → Settings**

:::cardgrid
:::card
**Browser Integrity Check: Off**

Blocks requests based on Cloudflare's client reputation database. Heavy-handed for most sites. Custom bot mitigation at the origin — fail2ban with nftables, rate limiting, a honeypot catch-all server block — is more precise and auditable. See the [fail2ban guide](/fail2ban-nftables-blacklists/) for the full setup.
:::
:::

**What Cloudflare still does**

Even with everything above disabled, Cloudflare continues to provide:

* **DDoS protection** — automatic, no configuration needed
* **Static asset caching** — respects the origin's `Cache-Control` and `Expires` headers
* **Anycast DNS** — routes visitors to the nearest edge node globally
* **Edge TLS termination** — handles the TLS handshake close to the user, reducing latency

That's the point. You're not disabling Cloudflare. You're disabling Cloudflare's opinions about your content. The infrastructure — the global network, the DDoS scrubbing, the edge caching — all still work. They just work without second-guessing you.

**A note for free-tier users**

Some features can't be toggled off through the dashboard UI on the free plan — the switch is either missing or locked behind a plan upgrade prompt. The AI Agent in your Cloudflare account page (the chat interface in the dashboard sidebar) can reach settings the UI won't show you. Ask it directly: "I do not want any JavaScript code injection on my site. Please turn off Rocket Loader, and anything else that would embed JavaScript or other non-origin files." The AI identifies every zone with those features enabled and offers to disable them — it'll ask for confirmation through a modal before making changes. I used this to get Cloudflare as transparent as possible without upgrading my plan. It can't unlock paid features, but it can turn off free-tier features that the dashboard hides behind a paywall prompt.

### Custom WAF rules: skip, block, and challenge

Nearly everything in the Cloudflare dashboard gets turned off. Three custom rules go in the opposite direction — they actively reduce load on the origin and keep bots off the backend entirely.

**Rule 1: Whitelist trusted IPs (Skip)**

Create a list at Account → Manage Account → Configurations → Lists. Name it `trusted_ips`. Add your home/office IPv4, your home IPv6 as a /64 subnet (ISPs typically assign a full /64, and individual devices within that prefix rotate), and the VPS's own IPv4 and IPv6 addresses.

Then create a custom rule at Security → WAF → Custom Rules with this expression:

```text
(ip.src in $trusted_ips)
```

Action: **Skip**. Check every WAF component in the skip options. Place this rule first in the list.

What it does: If you're developing from home, or if the server makes an outbound request that resolves through Cloudflare's proxy, the request bypasses all subsequent WAF rules — no managed challenges, no bot detection, no accidental blocks while you're fixing your own site. The origin's rate limiting and fail2ban still apply, but Cloudflare's layer gets out of your way.

**Rule 2: Block known-bot and never-legitimate paths (Block)**

The test for whether a path belongs here is simple: is there any legitimate visitor who would ever request it? Webshell filenames, `.env`, `.git`, Spring Boot actuator endpoints, Apache `server-status` — no human on a WordPress or Bludit stack has any business with these. A managed challenge would only burn a request; an outright block is correct.

```text
(http.request.uri.path eq "/.env")
or (http.request.uri.path eq "/.htaccess")
or (http.request.uri.path eq "/.DS_Store")
or (http.request.uri.path contains "../")
or (http.request.uri.path contains "/.git/")
or (http.request.uri.path contains "/cgi-bin/")
or (http.request.uri.path contains "/actuator")
or (http.request.uri.path eq "/server-status")
or (http.request.uri.path eq "/ws.php")
or (http.request.uri.path eq "/xwpg.php")
or (http.request.uri.path eq "/llw.php")
or (http.request.uri.path eq "/kerang.php")
or (http.request.uri.path eq "/phpinfo.php")
or (http.request.uri.path eq "/info.php")
or (http.request.uri.path eq "/xmlrpc.php")
or (http.request.uri.path eq "/readme.html")
or (http.request.uri.path eq "/license.txt")
or (http.request.uri.path contains ".yml")
or (http.request.uri.path contains ".yaml")
or (http.request.uri.path contains ".config")
or (http.request.uri.path contains ".bak")
or (http.request.uri.path contains ".dist")
or (http.request.uri.path contains ".swp")
or (http.request.uri.path contains ".tfstate")
or (http.request.uri.path contains ".tfvars")
or (http.request.uri.path contains "/wp-content/" and http.request.uri.path contains ".php")
```

Action: **Block**. Place this rule second, after the trusted-IP skip.

On this site the block rule matches roughly 8–12% of all requests over a 30-day window, depending on the domain — a meaningful share of traffic that no longer reaches the origin at all. `readme.html`, `license.txt`, and `xmlrpc.php` are included in the block rule for the same reason as everything else: the origin already denies them (the `wp.conf` blocks in the [WordPress installation guide](/installing-wordpress-on-nginx) cover all three), and no legitimate visitor is harmed by dropping them at the edge. If you use Jetpack or the WordPress mobile app and actually need `xmlrpc.php`, this is where you'd add an exception rather than a block — but for everyone else, it's pure probe traffic.

**Rule 3: Managed Challenge on human-possible paths**

The challenge rule is now much narrower than it was in earlier versions of this guide. It only covers paths a real person might legitimately request:

```text
(http.request.uri.path eq "/wp-login.php")
or (http.request.uri.path contains "/wp-admin/")
or (http.request.uri.path eq "/admin")
or (http.request.uri.path contains "/admin/")
```

Action: **Managed Challenge**. Place this rule third, after the block rule.

A Managed Challenge presents a browser checkpoint — JavaScript-based, non-interactive for real browsers, but a hard stop for the kind of automated scanner that doesn't render pages. A legitimate visitor to `/wp-admin/` or `/admin` solves it once and proceeds. Bots fail and drop.

One deliberate choice: these rules are kept identical across every domain rather than tuned per CMS. That means a Bludit or static site still challenges WordPress-login probes instead of hard-blocking them. A managed challenge on a path with no real user is still cheap — it never reaches origin — and keeping one ruleset means no per-domain drift to track. The block rule already catches the highest-volume probe patterns; the challenge rule handles the rest with minimal cost.

The rule order is load-bearing: skip (trusted IPs) first, then block, then challenge. Block before challenge means the cheap rejection happens before the interactive one, and your own addresses never see either. The Cloudflare rate-limiting rule, if you have one, sits after all three — the last line before origin, throttling what actually gets through.

None of this replaces nginx-level blocking. It sits in front of it. The `drop.conf` deny rules in [Securing Nginx and PHP](/securing-nginx-php/), the `wp.conf` blocks in the [WordPress installation guide](/installing-wordpress-on-nginx/), and the `bludit.conf` rules in the [Bludit installation guide](/installing-bludit-on-nginx/) are your defense-in-depth — if a request somehow clears the edge, nginx still drops it. But for the overwhelming majority of bots, Cloudflare now drops the connection before your VPS ever sees it.

<!-- pagebreak -->

### Origin hardening: what must be in place

Every Cloudflare feature you disable was doing something your origin wasn't. Now the origin has to carry its own weight. This checklist maps each Cloudflare feature to the origin configuration that replaces it — with links to the guides that walk through each one in detail.

Before you flip any Cloudflare switches, work through this list. If you disable a Cloudflare feature and don't know which origin setting replaces it, stop. Find the setting. Configure it. Test it. Then proceed.

**1. HTTPS enforcement**

_What Cloudflare would otherwise do:_ Always Use HTTPS, Automatic HTTPS Rewrites.

:::cardgrid
:::card
**Valid SSL certificate on every domain**

Let's Encrypt via certbot. No self-signed certs on production hostnames. Cloudflare in Full (Strict) mode validates the origin cert — if renewal fails, the site goes down with a 526 error. Covered in the [Let's Encrypt guide](/letsencrypt-certbot-without-nginx-plugin).
:::
:::card
**HTTP → HTTPS redirect**

A catch-all `server` block on port 80 that 301-redirects to `https://$host$request_uri`. No plain-HTTP content ever reaches an application. Included in both the [WordPress](/installing-wordpress-on-nginx/) and [Bludit](/installing-bludit-on-nginx/) installation guides.
:::
:::card
**No hardcoded `http://` URLs in content**

Automatic HTTPS Rewrites masked these; now they'll appear as mixed content warnings. Run `wp search-replace 'http://example.com' 'https://example.com' --dry-run` to check, then without the flag to fix. More in the [WP-CLI guide](/wp-cli-wordpress-vps-management/).
:::
:::card
**CMS site URLs set to HTTPS**

WordPress: `WP_HOME` and `WP_SITEURL` in wp-config.php or the database. Bludit: site URL in the admin panel. If your CMS thinks it lives at `http://`, every generated link will be wrong.
:::
:::

**2. HSTS (HTTP Strict Transport Security)**

What Cloudflare would otherwise do: Add its own HSTS header.

The origin must send its own `Strict-Transport-Security` header on every HTTPS response. If you use Let's Encrypt's Certbot, the `options-ssl-nginx.conf` snippet typically includes HSTS — verify it's present and not duplicated. One authority, one header.

There's a subtle nginx gotcha here: `add_header` in a parent block is replaced — not merged — by any `add_header` in a child `location` block. If you have a `location` block that sets its own headers for caching or CORS, repeat the HSTS line there. Otherwise those responses go out without it. The [Securing Nginx and PHP](/securing-nginx-php) guide covers this in the header hardening section.

```bash
# Verify HSTS is live on every domain
for domain in $(ls /etc/nginx/sites-enabled/); do
  curl -sI --resolve "$domain:443:127.0.0.1" "https://$domain" 2>/dev/null \
    | grep -i strict-transport || echo "$domain: MISSING"
done
```

Start with a short `max-age` (86400 — one day) while you verify everything works. Once you're confident every domain serves the header correctly, bump it to 63072000 (two years). Browsers that receive a long max-age will refuse to connect over plain HTTP for the full duration — there's no undo button.

**3. TLS protocol floor**

What Cloudflare would otherwise do: Terminate TLS and enforce a minimum protocol version.

Verify your nginx SSL configuration includes `ssl_protocols TLSv1.2 TLSv1.3;` — TLS 1.0 and 1.1 must be disabled. If you used Certbot, this is already set in `options-ssl-nginx.conf`. If you configured SSL manually, check it.

Certificate auto-renewal is critical. Cloudflare in Full (Strict) mode validates your origin cert on every connection. If renewal fails silently and the cert expires, Cloudflare returns a 526 error to every visitor. Certbot installs a systemd timer by default, but it's worth verifying:

```bash
# Check cert expiry across all domains
for dir in /etc/letsencrypt/live/*/; do
  domain=$(basename "$dir")
  echo -n "$domain: "
  openssl x509 -in "$dir/fullchain.pem" -noout -enddate 2>/dev/null | cut -d= -f2
done
```

**4. Bot mitigation and security headers**

What Cloudflare would otherwise do: Browser Integrity Check, some WAF protections, bot scoring.

Cloudflare's Browser Integrity Check is a blunt instrument — it blocks requests based on a reputation database you can't audit or tune. Your origin-level rules are precise, auditable, and work regardless of whether traffic passes through Cloudflare.

:::cardgrid
:::card
**Rate limiting**

`limit_req_zone` on PHP endpoints, login pages, and search. Prevents brute-force attacks and resource exhaustion. Covered in [Preventing Search Overload](/prevent-search-overload) and the [limit_req guide](/nginx-protection).
:::
:::card
**fail2ban + nftables**

Watches access and error logs for suspicious patterns. A catch-all honeypot server block catches bots that connect with bogus hostnames. The full setup — jails, AbuseIPDB reporting, crowd-sourced blacklists — is in the [fail2ban guide](/fail2ban-nftables-blacklists).
:::
:::card
**Common attack pattern blocking**

Deny access to `.env`, `.git`, `wp-config.php`, `xmlrpc.php`, hidden files, backup files, and known vulnerability probes. The `drop.conf` and `wp.conf` snippets in the [WordPress guide](/installing-wordpress-on-nginx), the `bludit.conf` rules in the [Bludit installation guide](/installing-bludit-on-nginx), and [Securing Nginx and PHP](/securing-nginx-php) cover the common patterns.
:::
:::card
**No version info leakage**

`server_tokens off;` in nginx. `expose_php = Off` in php.ini. Bots can't exploit version-specific vulnerabilities if they can't determine what versions you're running.
:::
:::

**5. PHP and application security**

What Cloudflare would otherwise do: Nothing directly. But a transparent proxy won't block a compromised plugin's outbound connections, won't stop a session fixation attack, and won't prevent code execution through a file upload vulnerability. That's all on you.

:::cardgrid
:::card
**PHP session hardening**

`session.cookie_secure = 1`, `session.cookie_httponly = 1`, `session.cookie_samesite = "Lax"`, `session.use_strict_mode = 1`. These prevent session theft over HTTP, JavaScript access to session cookies, and cross-site request forgery.
:::
:::card
**Disable dangerous PHP functions**

`disable_functions = exec, passthru, shell_exec, system, proc_open, popen` in the FPM pool config. A compromised plugin that can't call `exec()` is limited in what damage it can do.
:::
:::card
**`open_basedir` restriction**

Lock each site's PHP process to its document root plus `/tmp` and `/var/www/tmp`. Covered in the [Securing Nginx and PHP](/securing-nginx-php) guide — this is the filesystem half of multi-site isolation.
:::
:::card
**Disable WP-Cron (WordPress)**

`define('DISABLE_WP_CRON', true);` in `wp-config.php`. Run cron tasks via system crontab instead — prevents a PHP process from spawning on every page load. Covered in the [WordPress guide](/installing-wordpress-on-nginx).
:::
:::

**6. Real IP restoration**

Without real IP restoration, every request appears to come from a Cloudflare IP. Rate limiting, fail2ban, and access logs all become useless — you can't ban an IP if all you see is Cloudflare. The full setup — `set_real_ip_from` ranges, `CF-Connecting-IP` header, auto-update cron job, and the critical `$binary_remote_addr` vs `$realip_remote_addr` distinction for rate-limiting keys — is in the [Cloudflare Real IP](/cloudflare-real-ip-nginx) guide.

**7. Performance baseline**

What Cloudflare would otherwise do: Rocket Loader, Auto Minify, Polish, Mirage.

Cloudflare's content optimization features were offloading work from your origin. Without them, the origin must serve well-compressed, well-cached assets. If you weren't doing this before, your origin will feel slower after the switch — not because Cloudflare was making you fast, but because you weren't pulling your own weight.

:::cardgrid
:::card
**gzip compression**

`gzip on;` with appropriate `gzip_types`. Compresses text-based assets at the origin before they reach Cloudflare. Included in the static caching configuration of both CMS installation guides.
:::
:::card
**Static asset caching headers**

`expires max;` with `Cache-Control: public, immutable` for versioned assets and images. `must-revalidate, proxy-revalidate` for CSS/JS. Cloudflare respects these headers — set them correctly at the origin and the edge cache does the right thing automatically.
:::
:::card
**FastCGI buffer tuning**

Match buffer sizes to your workload. Fewer, larger buffers outperform many small ones for typical WordPress page responses. Covered in the [WordPress guide](/installing-wordpress-on-nginx) and [Bludit installation guide](/installing-bludit-on-nginx), Step 6.
:::
:::card
**OPCache and PHP-FPM pool sizing**

OPCache enabled with file cache for warm restarts. `pm.max_children` appropriate for your RAM — idle workers sitting on memory that could be disk cache are a performance drag. Covered in the [Securing Nginx and PHP](/securing-nginx-php) guide.
:::
:::

**Pre-flight validation**

Before touching any Cloudflare settings, run this from the VPS. All four checks should return clean results:

```bash
# 1. All certs valid?
for dir in /etc/letsencrypt/live/*/; do
  openssl x509 -in "$dir/fullchain.pem" -noout -enddate 2>/dev/null
done

# 2. HSTS header present on every domain?
for domain in $(ls /etc/nginx/sites-enabled/); do
  curl -sI --resolve "$domain:443:127.0.0.1" "https://$domain" 2>/dev/null \
    | grep -i strict-transport || echo "$domain: MISSING"
done

# 3. HTTP → HTTPS redirect working?
curl -sI --resolve "example.com:80:127.0.0.1" "http://example.com" \
  | grep -i location

# 4. PHP session settings live?
php-fpm8.5 -i | grep -E 'session\.(use_strict_mode|cookie_httponly|cookie_samesite|cookie_secure)'
```

If anything returns red, fix it at the origin first. Cloudflare can't compensate for a broken origin — in Full (Strict) mode, it won't even try.

<!-- pagebreak -->

### Troubleshooting: when the origin works but Cloudflare doesn't

In a transparent proxy setup, Cloudflare isn't modifying your content. But it is sitting between you and your users. That introduces a few failure modes worth memorizing — most of them involve caching.

**Stale CSS or JS after a deploy**

Cloudflare cached the old version. Purge the specific URL from Cloudflare Dashboard → Caching → Purge Cache → Custom Purge, or toggle Developer Mode on while you work (Dashboard → Caching → Developer Mode). Developer Mode bypasses cache entirely and auto-expires after three hours — good safety net if you forget to turn it off.

Long-term fix: use versioned or content-hash filenames (`style.a1b2c3d.css`). When the filename changes on deploy, cache invalidation is automatic — no purge needed.

**526 error (invalid SSL certificate)**

Cloudflare in Full (Strict) mode tried to connect to your origin over HTTPS and the SSL handshake failed. Your origin cert is expired, missing, or invalid.

```bash
# Check cert expiry
openssl x509 -in /etc/letsencrypt/live/example.com/fullchain.pem -noout -enddate

# Check if nginx is actually listening on 443
curl -sI --resolve "example.com:443:127.0.0.1" "https://example.com"
```

If the cert expired, `certbot renew`. If renewal failed silently, check `/var/log/letsencrypt/letsencrypt.log`. To prevent this entirely, add a renewal hook that reloads nginx after every successful renewal:

```bash
# /etc/letsencrypt/renewal-hooks/deploy/nginx-reload.sh
#!/bin/bash
systemctl reload nginx
```

**Mixed content warnings but the origin is all HTTPS**

A hardcoded `http://` URL exists in your content. Cloudflare's Automatic HTTPS Rewrites was silently fixing these — now that it's off, you see the real problem. Browser DevTools → Console → filter for "mixed content" to find the exact URLs, then fix them at the source:

```bash
# WordPress search-replace — always --dry-run first
wp search-replace 'http://example.com' 'https://example.com' --dry-run
```

**Cloudflare IPs in access logs instead of visitor IPs**

If your logs show 172.70.x.x or 162.158.x.x for every request, real IP restoration isn't working. Verify `real_ip_header CF-Connecting-IP;` is set and that your `cloudflare.conf` is included at the `http { }` level in `nginx.conf` — not inside a server block. The full setup is in the [Cloudflare Real IP](/cloudflare-real-ip-nginx) guide.

**Rate limiting or fail2ban blocking legitimate users**

If real IP restoration isn't working, fail2ban sees all traffic from Cloudflare IPs as one "user" — one bad actor triggers a ban that blocks everyone. Even with real IPs working, tune `limit_req` rates conservatively: Cloudflare aggregates traffic, so multiple users can share the same edge IP. Use higher fail2ban thresholds than you would on a bare-metal server.

**Bypassing Cloudflare to test the origin**

When you need to confirm whether an issue is Cloudflare or your origin, test directly from the VPS:

```bash
# Gold standard — from the VPS, bypasses Cloudflare completely
curl -sI --resolve example.com:443:127.0.0.1 https://example.com

# From any machine — requires knowing the origin IP
curl -sI https://203.0.113.50 -H "Host: example.com"

# For browser testing — add to /etc/hosts temporarily
# 203.0.113.50 example.com
# (Remove the entry when done testing)
```

**One-liner health check**

Run this from the VPS whenever something feels off. If all three sections return green, the problem is at the Cloudflare layer — check caching, DNS, or SSL mode. If anything returns red, fix the origin first:

```bash
echo "=== Nginx ===" && systemctl is-active nginx && \
echo "=== PHP-FPM ===" && systemctl is-active php8.5-fpm && \
echo "=== Certs ===" && for d in /etc/letsencrypt/live/*/; do \
  echo -n "$(basename $d): "; \
  openssl x509 -in "$d/fullchain.pem" -noout -enddate 2>/dev/null | cut -d= -f2; \
done && \
echo "=== HSTS ===" && for d in $(ls /etc/nginx/sites-enabled/); do \
  echo -n "$d: "; \
  curl -sI --resolve "$d:443:127.0.0.1" "https://$d" 2>/dev/null \
    | grep -i strict-transport || echo "MISSING"; \
done
```

---

### Result

With this configuration, SSL Labs grades the domain at A+ — not because Cloudflare is carrying the score, but because the origin is correctly configured and Cloudflare is simply not interfering. The origin is the single source of truth for every security decision. Cloudflare provides the global network, the edge caching, and the DDoS scrubbing. Everything else — every header, every redirect, every security policy — is yours.
