---
title: "Installing WordPress 7.1.5 on Nginx"
date: "2026-05-11 21:32:04"
summary: "A production-ready Nginx configuration for WordPress 6.9.4 — security blocks, static caching, Cloudflare real-IP, rate limiting, and wp-config.php essentials tuned for performance."
category: "cms-guides"
tags: [wordpress,nginx,php-fpm,hardening,performance]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. Each configuration is audited for production stability and modern security standards."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "Tested against current stable releases. While optimized for the stack above, core logic remains relevant for Nginx 1.26+ and PHP 8.2+ environments."
    updates:
    - date: "2026-11-25"
      text: "Bumped to WordPress 7.1.5. Synced `drop.conf`, `static.conf`, and `php.conf` code blocks with production — archive hard-deny added to `drop.conf`, `@404static` fallback and HSTS headers added to `static.conf`, `limit_req`/`limit_conn` 429 statuses added to `php.conf`. Corrected Step 6: `fastcgi_intercept_errors off` so CMS error pages pass through, and removed `fastcgi_ignore_client_abort` (no longer needed with wp-cron offloaded to WP-CLI). Zone definitions expanded (`botstop`, `phpzone`)."
    - date: "2026-11-10"
      text: "Bumped to WordPress 7.1.4 (current stable). Updated prerequisites to match current recommendations — PHP 8.3+, MariaDB 10.11+ or MySQL 8.0+. Added cross-link to the PHP defense-in-depth guide. Confirmed stack versions: Nginx 1.31.8, PHP-FPM 8.5.12." 
    - date: "2026-06-11"
      text: "Replaced blanket `www-data:www-data` ownership with `user:www-data` — files owned by the SSH/SFTP user, group `www-data`. Base permissions 755/644 across the install; only `wp-content/uploads`, `plugins`, `themes`, and `upgrade` get 775/664 so PHP (running as `www-data`) can write only where needed and nowhere else. Added `chmod 640` on `wp-config.php` to close the world-readable hole."
    - date: "2026-06-07"
      text: "Restructured the server block to use modular snippets with hyphenated naming (`wp.conf`, `wp-installed.conf`, `static.conf`, `php.conf`). Moved `client_max_body_size` from the server-block level into the `/wp-admin` location where uploads actually happen — bumped to 16M with a note about matching `php.ini` upload/post limits. Added explicit `try_files` with `$is_args$args` to `/wp-admin`. Removed `ssl_trusted_certificate` — Let's Encrypt phased out OCSP stapling and the chain is bundled in `fullchain.pem`. Moved ACME renewal out of `drop.conf` into `listen.conf`. Expanded the sensitive-file deny block (added `wp-settings.php`, `wp-mail.php`; removed defunct `wp-links-opml.php`). Added WP-CLI cron cross-link as the preferred alternative to curl. Introduced `listen.conf` as the consolidated SSL/HSTS/ACME include. FastCGI buffers tuned to `16 16k` to match current production."
    - date: "2026-05-26"
      text: "Added `fastcgi.conf` note to Step 6 — distros that ship it (Debian/Ubuntu) include the full CGI variable set; `fastcgi_params` users should verify `SCRIPT_FILENAME` and `HTTP_HOST` are present."
    - date: "2026-05-21"
      text: "Bumped to WordPress 7.0. Added MySQL 8.0+ / MariaDB 10.6+ prerequisite (new database floor in WP 7.0). Added sitemap location rules. Updated stack versions: Nginx 1.30.1, PHP-FPM 8.5.6."
    - date: "2026-05-11"
      text: "Initial publication covering security blocks, directory protection, static caching, FastCGI tuning, rate limiting, and wp-cron offloading."
---

WordPress powers a staggering share of the web, and its Nginx configuration has been refined over years of real-world abuse. This guide walks through a production setup for WordPress 7.1 — the same stack running behind this site — with CMS-specific blocks, static caching, rate limiting, and PHP-FPM tuning that actually makes a difference under load.

**Prerequisites**

* Nginx 1.18+
* PHP-FPM 8.3+ (WordPress 7.1 recommends PHP 8.3+; it still runs on PHP 7.4+, which is end-of-life and should be avoided)
* MySQL 8.0+ or MariaDB 10.11+ (current recommended database floor)
* PHP extensions: `mysqli` (or `mysqlnd`), `curl`, `json`, `mbstring`, `gd` (or `imagick`), `zip`
* APCu and opcache enabled for object caching and PHP acceleration
* A domain name pointed to your server
* SSL certificates via Let's Encrypt

---

### Step 1: Download WordPress

The ownership model here is deliberate: files are owned by your SSH/SFTP user with `www-data` as the group. PHP-FPM runs as `www-data` — the standard Debian/Ubuntu default. Most of WordPress should not be writable by PHP; only a handful of directories get group-write permissions so WordPress can handle uploads, plugin installs, and updates from the admin panel.

```bash
# Create the web root
sudo mkdir -p /var/www/mysite.com/public_html

# Download WordPress
cd /tmp
wget https://wordpress.org/wordpress-7.1.5.zip
sudo unzip wordpress-7.1.5.zip -d /var/www/mysite.com/public_html

# Ownership: your user owns the files, www-data is the group.
# Replace 'user' with your actual SSH/SFTP username.
sudo chown -R user:www-data /var/www/mysite.com/public_html

# Base permissions: 755 on directories, 644 on files.
# These are the only permissions the vast majority of WordPress needs.
# Nginx (www-data) gets read+traverse via the group bits.
sudo find /var/www/mysite.com/public_html -type d -exec chmod 755 {} \;
sudo find /var/www/mysite.com/public_html -type f -exec chmod 644 {} \;

# WordPress needs to write to these four directories from the admin panel.
# 775 = owner (user) full, group (www-data) full, others read+traverse.
# 664 = owner full, group full, others read-only.
# PHP-FPM runs as www-data, so group-write is what lets it create and
# delete files here — and nowhere else.
sudo find /var/www/mysite.com/public_html/wp-content/uploads   -type d -exec chmod 775 {} \;
sudo find /var/www/mysite.com/public_html/wp-content/uploads   -type f -exec chmod 664 {} \;
sudo find /var/www/mysite.com/public_html/wp-content/plugins   -type d -exec chmod 775 {} \;
sudo find /var/www/mysite.com/public_html/wp-content/plugins   -type f -exec chmod 664 {} \;
sudo find /var/www/mysite.com/public_html/wp-content/themes    -type d -exec chmod 775 {} \;
sudo find /var/www/mysite.com/public_html/wp-content/themes    -type f -exec chmod 664 {} \;

# wp-content/upgrade is used during core/plugin/theme updates and may
# not exist on a fresh install — create it if it's missing
sudo mkdir -p /var/www/mysite.com/public_html/wp-content/upgrade
sudo chown user:www-data /var/www/mysite.com/public_html/wp-content/upgrade
sudo chmod 775 /var/www/mysite.com/public_html/wp-content/upgrade
```

**Why this model.**  The common shortcut is `chown -R www-data:www-data` on everything — that means your SSH/SFTP user doesn't own anything, every edit requires `sudo`, and PHP (as the file owner) can write to every file and directory regardless of the permission bits. Flipping it around — you own the files, `www-data` is only the group — means you can SSH in and edit files directly. More importantly, PHP cannot write anywhere except the four directories above: `wp-content/uploads`, `wp-content/plugins`, `wp-content/themes`, and `wp-content/upgrade`. The rest of the install stays at 755/644, which PHP sees as read-only through the group bits. A compromised plugin that tries to modify `index.php` or `wp-settings.php` hits a permissions wall. You may still require sudo if you need to modify or remove content created with the ownership `www-data:www-data` from the shell.

If your system user was created with its own private group (e.g. `user:user`), run this first so `www-data` becomes the group:

```bash
sudo chown -R user:www-data /var/www/mysite.com/public_html
```

---

### Step 2: Base Nginx server block

This is the smallest configuration that will get WordPress running. As with any minimal config, it omits security hardening and static caching — the full production version is at the end of the article.

```nginx
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name mysite.com;

    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    root /var/www/mysite.com/public_html;

    access_log /var/log/nginx/mysite.access.log;
    error_log /var/log/nginx/mysite.error.log;

    location / {
        try_files $uri $uri/ /index.php$is_args$args;
    }

    location ~ \.php$ {
        try_files $uri =404;
        include fastcgi_params;
        fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
    }
}
```

* `try_files $uri $uri/ /index.php$is_args$args;` — The standard WordPress front controller. Static files and directories are served directly; everything else routes through `index.php` with query strings preserved. WordPress handles its own permalink routing from there.
* `try_files $uri =404;` in the PHP block prevents WordPress from executing non-existent PHP files — a request for `/uploads/hack.png/index.php` gets a 404 before PHP ever sees it.
* No `client_max_body_size` at the server-block level — uploads belong in the admin area. The `/wp-admin` location block in the next section sets this instead. Whatever you set there, match it in `php.ini`: `upload_max_filesize` should equal the Nginx limit, and `post_max_size` should be a couple megabytes larger to accommodate the rest of the form data. A mismatch means either Nginx rejects the upload before PHP sees it, or PHP accepts body payloads Nginx already dropped.

The `ssl_trusted_certificate` directive is absent here — Let's Encrypt phased out OCSP stapling in 2025, and the chain certificate is already bundled in `fullchain.pem`. Only `ssl_certificate` and `ssl_certificate_key` are needed.

At this point you can visit `https://mysite.com` and run the famous five-minute WordPress installer. But don't stop here — the next sections are where the real configuration happens.

---

### Step 3: WordPress-specific blocks

These rules handle security and routing for WordPress. All of them must appear before the general `location ~ \.php$` handler — Nginx processes regex locations in order, and the first match wins. Save this as `wp.conf` and include it from your server block:

```nginx
# wp.conf — WordPress security and routing

# Block access to sensitive WordPress files
location ~* ^/(wp-config\.php|wp-settings\.php|wp-mail\.php|readme\.html|license\.txt) {
    deny all;
    access_log off;
    log_not_found off;
}

# Block PHP execution in the uploads directory
location ~* ^/wp-content/uploads/.*\.php$ {
    deny all;
    access_log off;
    log_not_found off;
}

# Block xmlrpc.php (major brute-force and DDoS vector)
location = /xmlrpc.php {
    deny all;
    access_log off;
    log_not_found off;
}

# Admin area — no caching, body size for uploads, explicit front-controller routing
location /wp-admin {
    expires 0;
    client_max_body_size 16M;
    try_files $uri $uri/ /index.php$is_args$args;
}

# Sitemap routes — pass through to WordPress, cache for 1 hour
location = /sitemap.xml       { try_files $uri /index.php$is_args$args; expires 1h; }
location = /wp-sitemap.xml    { try_files $uri /index.php$is_args$args; expires 1h; }
location = /sitemap_index.xml { try_files $uri /index.php$is_args$args; expires 1h; }
location ~* ^/wp-sitemap-.*\.xml$ {
    try_files $uri /index.php$is_args$args;
    expires 1h;
}
```

The `/wp-admin` block does three things: `expires 0` prevents browsers from caching admin pages (stale admin pages cause more problems than they solve), `client_max_body_size 16M` scopes uploads to where they actually happen instead of the entire server block, and the explicit `try_files` ensures query strings survive the internal redirect — `$is_args$args` appended to `/index.php` is what lets plugin pages with long query strings (`/wp-admin/admin.php?page=some-plugin&tab=settings`) route correctly.

For themes that import demo content — Avada being a common example — the default 16 MB may not be enough. Bump `client_max_body_size` to 32M in this block and match it in `php.ini` with `upload_max_filesize = 32M` and `post_max_size = 34M`. For most WordPress sites where the heaviest upload is a photo or a PDF, 16 MB is plenty.

A note on `xmlrpc.php`: If you use the WordPress mobile app or Jetpack, you need XML-RPC. For everyone else, blocking it eliminates a persistent source of brute-force login attempts and pingback amplification attacks. Nginx dropping the request before PHP sees it saves CPU cycles and PHP-FPM workers that would otherwise spin up for every bot hammering the endpoint.

**Why sitemap rules are here:**  SEO plugins like Yoast and Rank Math generate sitemaps dynamically through WordPress. Without explicit location blocks for sitemap paths, those requests fall through to the generic `location /` handler — which works, but the `try_files` fallback to `index.php` means Nginx can't apply any caching headers. Adding these rules lets you set `expires 1h` on sitemap responses, keeping crawlers from re-fetching them on every pass. The paths cover the core WordPress sitemap (`/wp-sitemap.xml` and its paginated variants), the common Yoast/Rank Math single-sitemap convention (`/sitemap.xml` and `/sitemap_index.xml`), and any plugin that writes to the root.

On sites where WordPress is already installed, also block the setup-config installer. Save as `wp-installed.conf`:

```nginx
# wp-installed.conf — block the installer on existing sites
location = /wp-admin/setup-config.php {
    deny all;
    access_log off;
    log_not_found off;
}
```

<!-- pagebreak -->

### Step 4: Directory protection and housekeeping

These are the same `drop.conf` rules that apply to any site — deny hidden files, backup files, and common config extensions:

```nginx
# drop.conf

# Deny CGI-bin probes outright
location ~* /cgi-bin/ {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Deny hidden files
location ~ /\. {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Deny backup files
location ~ ~$ {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Deny sensitive extensions
location ~* \.(yml|yaml|tfstate|tfvars|config|env|bak|swp|dist|sql|war|jar)$ {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Archives and compressed dumps — hard-deny on this server; no public
# download path exists. If your site serves archives, remove this block
# and use the throttled archive location in static.conf instead.
location ~* \.(zip|tar|gz|tgz|bz2|tbz2|xz|7z|rar)$ {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Handle favicon.ico cleanly
location = /favicon.ico {
    access_log off;
    log_not_found off;
    try_files $uri =204;
}

# Handle robots.txt — WordPress generates this dynamically
location = /robots.txt {
    try_files $uri /index.php;
}
```

The `botstop` zone referenced by the deny blocks is defined in `nginx.conf` at the `http { }` level — `limit_req_zone $binary_remote_addr zone=botstop:1m rate=1r/m;`. The full setup, including the either/or decision for sites that legitimately serve archives, lives in the [Securing Nginx and PHP](/securing-nginx-php/) guide. If you serve archive downloads, remove the archive deny block here and add the throttled archive location from that guide to `static.conf`.

If you're using Let's Encrypt with certbot, the renewal challenge needs a `.well-known/acme-challenge` path accessible on port 80 and 443 (if auto redirecting non-SSL traffic). Rather than scattering this across individual server blocks, it lives in `listen.conf` — a consolidated snippet that handles SSL, HSTS, and the ACME renewal path in one include. The [Securing Nginx and PHP](/securing-nginx-php/) guide covers the full `listen.conf` setup. Without it, certbot's automated renewal fails silently at the next expiry.

---

### Step 5: Static file caching

WordPress themes and plugins ship a lot of static assets. Caching them aggressively at the Nginx level keeps PHP-FPM free for requests that actually need it. Save as `static.conf`:

```nginx
# static.conf

location @404static {
    return 404;
}

# Images with optional WebP sibling
location ~* \.(png|jpg|jpeg)$ {
    try_files $uri$webp_suffix $uri @404static;
    expires max;
    add_header Vary Accept;
    add_header Cache-Control "public, no-transform, immutable";
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
}

# Images that are already compressed / fonts
location ~* \.(gif|ico|webp|woff2|woff|ttf)$ {
    try_files $uri @404static;
    expires max;
    add_header Pragma public;
    add_header Cache-Control "public, no-transform, immutable";
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
}

# CSS, JS, SVG, text — cache aggressively but allow revalidation
location ~* \.(css|js|html|htm|txt|xml|svg)$ {
    gzip_static on;
    try_files $uri @404static;
    expires max;
    add_header Pragma public;
    add_header Cache-Control "public, must-revalidate, proxy-revalidate";
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
}
```

Missing static files now return a clean 404 through the named `@404static` location instead of falling through to WordPress — saving a PHP-FPM worker and a database query for every broken asset reference. The `$webp_suffix` variable in the image block comes from a `map` defined in the [WebP guide](/serving-webp-without-a-wordpress-plugin-nginx-cli/); without that map, drop `$uri$webp_suffix` and serve the original directly. HSTS is repeated in every block because Nginx replaces parent `add_header` directives rather than merging them — the rationale is in the [Securing Nginx and PHP](/securing-nginx-php/) guide.

---

### Step 6: PHP handler and FastCGI tuning

WordPress benefits from PHP-FPM tuning at both the Nginx and pool levels. Save as `php.conf`:

```nginx
# php.conf
location ~ \.php$ {
    limit_req zone=phpzone burst=10 nodelay;
    limit_req_status 429;
    limit_conn phplimit 5;
    limit_conn_status 429;
    try_files $uri =404;
    fastcgi_intercept_errors off;

    include fastcgi_params;
    fastcgi_param PHP_ADMIN_VALUE "open_basedir=$document_root:/usr/share/php/:/var/www/tmp:/tmp";

    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}
```

If your Nginx installation ships a `fastcgi.conf` file (common on Debian/Ubuntu builds), use it instead of `fastcgi_params` — it includes the full set of expected CGI variables like `SCRIPT_FILENAME`, `HTTP_HOST`, and `HTTPS`. Installations from the official nginx.org APT repository typically only include `fastcgi_params`. That's fine — just make sure your PHP handler provides the equivalent variables, especially `SCRIPT_FILENAME` and `HTTP_HOST`. The rest of the variables in `fastcgi.conf` are optional or legacy.

At the `nginx.conf` `http { }` level, these FastCGI directives optimize how Nginx talks to PHP-FPM for a WordPress workload:

```nginx
# In http { } — applies to all PHP locations
fastcgi_max_temp_file_size 0;
fastcgi_buffers 16 16k;
fastcgi_read_timeout 180;
```

`fastcgi_intercept_errors off` — Passes PHP's own responses through instead of replacing them with Nginx error pages. WordPress and Bludit both render their 404 and error pages through the active theme, and those are the pages your visitors should see. Turning interception on would swap the CMS's styled not-found page for Nginx's generic one, which is the opposite of helpful.

`fastcgi_ignore_client_abort` is deliberately absent. It mattered when wp-cron fired on page loads — a visitor closing their browser mid-request could cancel a scheduled task. With `DISABLE_WP_CRON` set and cron running through WP-CLI in the system crontab (Step 8), there's no page-load task left to protect. If you ever re-enable the built-in cron, add `fastcgi_ignore_client_abort on;` back to the handler.

`fastcgi_intercept_errors` is set at the PHP location level, in `php.conf`, because that's the only place it has meaning — it affects how Nginx treats the FastCGI response, and there's no reason to declare it globally for server blocks that have no PHP handler. The http-level block above covers only the buffer and timeout tuning that applies to every PHP location on the box.

`fastcgi_max_temp_file_size 0` — Disables buffering PHP responses to disk. Keeps everything in memory and avoids I/O bottlenecks on busy sites. Only safe if your PHP responses fit within your buffer configuration (which they will for normal WordPress pages).

`fastcgi_buffers 16 16k` — 16 buffers of 16 KB each (256 KB total). Fewer, larger buffers outperform many small ones for typical WordPress page responses — the admin area, plugin pages, and certain themes push more markup than a typical PHP app.

`fastcgi_read_timeout 180` — 180-second timeout for PHP responses. Accommodates slow WordPress admin operations like plugin updates, media processing, and backup generation that can take well over the default 60 seconds.

On the PHP-FPM side, make sure `cgi.fix_pathinfo = 0` in your `php.ini`. When enabled, PHP tries to guess which file you meant if the requested path doesn't exist. When disabled, it only executes the exact file requested — defense in depth alongside `try_files $uri =404;`.

The `fastcgi_param PHP_ADMIN_VALUE` line carries `open_basedir` scoped to `$document_root`, which resolves per-server-block even though the snippet is shared across every site. Each install's PHP is locked to its own directory tree, plus the system PHP libraries and temp directories it needs for uploads and sessions. On a multi-site box, that's what stops a compromised plugin on one site from reading `wp-config.php` on another. If a plugin breaks because it reads outside the document root, extend the path list or remove the line — but know what you're giving up. The full rationale is in the [Securing Nginx and PHP](/securing-nginx-php/) guide.

When the vulnerability lives in PHP's engine rather than in your configuration, those same layers become the containment boundary — the patch fixes the bug, and per-site isolation decides what an attacker can actually reach before you deploy it. [PHP Defense in Depth After PHP2Shell](/php-defense-in-depth-after-php2shell/) covers that distinction in detail.

<!-- pagebreak -->

### Step 7: Rate limiting and connection limits

WordPress login pages, search results, and uncached PHP endpoints are targets for brute-force and flood attacks. Define your zones in `nginx.conf` and apply them in your server block. The PHP handler lives in `php.conf`, not inline — update it rather than adding a second PHP location:

```nginx
# In nginx.conf http { } block
limit_req_zone $binary_remote_addr zone=login:10m rate=1r/m;
limit_req_zone $binary_remote_addr zone=botstop:1m rate=1r/m;
limit_conn_zone $binary_remote_addr zone=phplimit:10m;
limit_req_zone $binary_remote_addr zone=phpzone:1m rate=5r/s;

# In your WordPress server block — login page
location = /wp-login.php {
    limit_req zone=login burst=2 nodelay;
    limit_req_status 429;
    try_files $uri =404;
    include fastcgi_params;
    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}

# In php.conf — applies to all PHP requests
location ~ \.php$ {
    limit_req zone=phpzone burst=10 nodelay;
    limit_req_status 429;
    limit_conn phplimit 5;
    limit_conn_status 429;
    try_files $uri =404;
    fastcgi_intercept_errors off;

    include fastcgi_params;
    fastcgi_param PHP_ADMIN_VALUE "open_basedir=$document_root:/usr/share/php/:/var/www/tmp:/tmp";

    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}
```

Both limits return 429 rather than the default 503, so fail2ban sees a consistent signal: 403 for forbidden paths, 429 for rate or connection abuse. The 503 default is deliberately avoided — it means "the server can't handle this right now," which can happen under legitimate load.

The login page gets one request per minute with a burst of two (for legitimate password errors and retries). The PHP handler caps any single IP to five concurrent PHP requests — enough for a browser loading multiple uncached pages, not enough for an attacker to exhaust your PHP-FPM pool.

These examples use `$binary_remote_addr` (the visitor's IP as Nginx sees it). If your site runs behind Cloudflare or another reverse proxy, you'll want to restore real visitor IPs first — otherwise you're rate-limiting Cloudflare's IPs instead of your actual visitors. See [Restoring Real Visitor IPs with Cloudflare and Nginx](/cloudflare-real-ip-nginx/) for the complete setup.

---

### Step 8: wp-config.php essentials

A few lines in `wp-config.php` that make a difference in production:

```php
// Disable the built-in cron — use a system cron job instead.
// WordPress's default cron fires on every page load, which adds
// latency for visitors and misses scheduled tasks on low-traffic sites.
define('DISABLE_WP_CRON', true);
```

Replace the built-in cron with a system cron job. If you have WP-CLI installed, it avoids the PHP-FPM overhead of a curl request entirely — `wp cron event run --due-now` fires scheduled tasks directly at the command line with no Nginx or PHP-FPM worker involved. The [WP-CLI guide](/wp-cli-wordpress-vps-management/) covers the full cron management workflow. If you're not using WP-CLI, curl with `--resolve` still works:

```bash
# /etc/cron.d/wordpress — or use wp-cli: wp cron event run --due-now
*/10 * * * * www-data curl -s --resolve mysite.com:443:127.0.0.1 \
  https://mysite.com/wp-cron.php?doing_wp_cron > /dev/null 2>&1
```

```php
// Increase memory limits if your default PHP pool is conservative
define('WP_MEMORY_LIMIT', '256M');
define('WP_MAX_MEMORY_LIMIT', '256M');

// Debugging — off in production (this is the default, but be explicit)
define('WP_DEBUG', false);
```

**Lock down wp-config.php.**  After the WordPress installer creates this file, it contains your database credentials. Nginx already blocks direct web access to it via the `wp.conf` rules from Step 3, but the file permissions from Step 1 (644) leave it world-readable — any other system user can read your database credentials. Tighten that:

```bash
# 640 = read+write for owner (your user), read-only for group (www-data),
# nothing for others. PHP-FPM runs as www-data, so it can still read
# the credentials. No other system user can.
sudo chmod 640 /var/www/mysite.com/public_html/wp-config.php
```

---

### Step 9: Redirect www and HTTP to HTTPS

```nginx
# Redirect www to non-www
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name www.mysite.com;

    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    return 301 https://mysite.com$request_uri;
}

# Redirect plain HTTP to HTTPS
server {
    listen 80;
    listen [::]:80;
    server_name mysite.com www.mysite.com;
    return 301 https://mysite.com$request_uri;
}
```

<!-- pagebreak -->

### Putting it all together

The production server block includes a `listen.conf` snippet that consolidates SSL listening, HSTS, and `.well-known` paths into one include that always runs first. The full file is covered in the [Securing Nginx and PHP](/securing-nginx-php/) guide — the short version is that it handles interfaces, TLS settings, and the ACME renewal path so the rest of the server block doesn't have to think about SSL infrastructure.

```nginx
server {
    include snippets/listen.conf;
    server_name mysite.com;

    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    root /var/www/mysite.com/public_html;

    access_log /var/log/nginx/mysite.access.log combined if=$log_ip;
    error_log /var/log/nginx/mysite.error.log;

    # --- WordPress-specific blocks ---
    include snippets/wp.conf;
    include snippets/wp-installed.conf;

    # --- WordPress front controller ---
    location / {
        try_files $uri $uri/ /index.php$is_args$args;
    }

    # --- Rate-limited login ---
    location = /wp-login.php {
        limit_req zone=login burst=2 nodelay;
        try_files $uri =404;
        include fastcgi_params;
        fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
    }

    # --- Housekeeping ---
    include snippets/drop.conf;

    # --- Static caching ---
    include snippets/static.conf;

    # --- PHP processing ---
    include snippets/php.conf;
}
```

WordPress is now running behind Nginx with CMS-specific blocks for security and routing, directory protection, aggressive static caching, wp-cron offloaded to the system scheduler, and rate limits on both the login page and all PHP handlers. PHP runs as `www-data` with group-write access only to the four directories it actually needs — uploads, plugins, themes, and upgrades — while the rest of the install remains read-only to the web server.
