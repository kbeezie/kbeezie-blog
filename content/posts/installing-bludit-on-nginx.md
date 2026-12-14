---
title: "Installing Bludit 3.22.0 on Nginx"
date: "2026-05-11 19:45:01"
summary: "A production-ready Nginx configuration for the flat-file Bludit CMS — directory protection, static caching, PHP-FPM tuning, and Cloudflare compatibility."
category: "cms-guides"
tags: [bludit,nginx,php-fpm,performance]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. Each configuration is audited for production stability and modern security standards"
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
    - date: "2026-12-14"
      text: "kbeezie.com moved to a static Next.js export. This article documents the previous stack and remains accurate as a guide; it no longer describes this site's own infrastructure."
    - date: "2026-11-25"
      text: "Synced `drop.conf`, `static.conf`, and `php.conf` code blocks with production — archive hard-deny and `sql`/`war`/`jar` added to `drop.conf`, `@404static` fallback and HSTS headers added to `static.conf`, `limit_req`/`limit_conn` 429 statuses and `open_basedir` added to `php.conf`. Numbered the final server-block section as Step 7 to fix the sequence jump."
    - date: "2026-06-07"
      text: "Renamed `bludit_security.conf` → `bludit.conf`. Added `/admin` location block with `expires 0`, `client_max_body_size 4M`, and explicit `try_files` — `/admin` is a virtual path that doesn't exist on disk, so `try_files` is essential for the admin panel to load. Moved `client_max_body_size` from server-block level into the admin location where uploads happen. Removed `ssl_trusted_certificate` — Let's Encrypt phased out OCSP stapling and the chain is bundled in `fullchain.pem`. Renamed `static_caching.conf` → `static.conf`. Moved ACME renewal out of `drop.conf` into `listen.conf`, with a note about cross-linking to the securing guide. Updated final server block to use `listen.conf`, `$log_ip` conditional logging, and `snippets/` naming convention. Bumped Nginx to 1.31.1, PHP socket to 8.5." 
    - date: "2026-05-26"
      text: "Corrected `bl-kernel` protection rule — replaced the documented `^~ /bl-kernel/*.php` prefix location with `~* ^/bl-kernel/.*\\.php$` regex location. The Bludit docs carry this over from Apache `mod_rewrite` syntax; Nginx prefix locations don't evaluate wildcards. Also added `fastcgi.conf` note to Step 6."
    - date: "2026-05-21"
      text: "Production audit — bumped Bludit to 3.22.0, Nginx to 1.30.2, PHP-FPM to 8.5.6. Moved sitemap rule into `bludit_security.conf` using `try_files` instead of a separate `alias` block. Added `.well-known/traffic-advice` and `tdmrep.json` exceptions to housekeeping. Replaced inline Cloudflare IP list with a link to the full Cloudflare Real IP guide. Updated `limit_conn_zone` size to `1m` to match current production tuning."
---

Bludit is a flat-file CMS — no database, just text files and JSON on disk. Content is stored in flat files under `/bl-content/pages/` and configuration lives in JSON. Depending on which editor you enable (TinyMCE, or the default Markdown processor), your posts will be stored as either HTML or Markdown — but the Nginx configuration is the same either way.

**Prerequisites**

* Nginx 1.18+
* PHP-FPM 8.1+ (Bludit 3.x requires PHP 7.4+, but 8.1+ is recommended for performance and security)
* A domain name pointed to your server
* SSL certificates — the examples below assume Let's Encrypt via Certbot

---

### Step 1: Download and place Bludit

```bash
# Create the web root
sudo mkdir -p /var/www/mysite.com/public_html

# Download Bludit (free version) or grab the Pro zip from Patreon
cd /tmp
wget https://www.bludit.com/releases/bludit-3-22-0.zip
sudo unzip bludit-3-22-0.zip -d /var/www/mysite.com/public_html

# Set ownership — your user owns the files, www-data is the group.
# Replace 'user' with your actual SSH/SFTP username.
sudo chown -R user:www-data /var/www/mysite.com/public_html

# Base permissions: 755 on directories, 644 on files
sudo find /var/www/mysite.com/public_html -type d -exec chmod 755 {} \;
sudo find /var/www/mysite.com/public_html -type f -exec chmod 644 {} \;

# Bludit writes flat files and caches under bl-content/ — group-write there only
sudo find /var/www/mysite.com/public_html/bl-content -type d -exec chmod 775 {} \;
sudo find /var/www/mysite.com/public_html/bl-content -type f -exec chmod 664 {} \;
```

Bludit has no remote plugin or theme installer — everything is uploaded by SFTP, and the only writes the application performs at runtime are to its own content and cache files under `bl-content/`. That makes the tighter WordPress-style model free to adopt: your user owns everything, `www-data` is the group, and group-write exists only where Bludit actually writes. Core files stay read-only to PHP.

---

### Step 2: Base Nginx server block

Below is the smallest configuration that will get Bludit running. _It omits security hardening, static caching, and several production niceties — don't use it as-is on a live site._ The full, production-ready configuration is at the end of this article.

```nginx
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name mysite.com;

    # SSL certificates (Let's Encrypt)
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    root /var/www/mysite.com/public_html;

    access_log /var/log/nginx/mysite.access.log;
    error_log /var/log/nginx/mysite.error.log;

    # Bludit's front controller — everything routes through index.php
    location / {
        try_files $uri $uri/ /index.php$is_args$args;
    }

    # PHP processing
    location ~ \.php$ {
        try_files $uri =404;
        include fastcgi_params;
        fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
    }
}
```

A few things to note:

* `try_files $uri $uri/ /index.php$is_args$args;` — This is Bludit's entire routing mechanism. Static files and directories are served directly; everything else falls through to Bludit's `index.php` with any query string preserved.
* No `client_max_body_size` at the server-block level — uploads belong in the admin area. The Bludit admin uses virtual paths (`/admin` doesn't exist on disk), so the `/admin` location block in the next section handles body size and routing together.
* The `ssl_trusted_certificate` directive is absent — Let's Encrypt phased out OCSP stapling in 2025, and the chain certificate is already bundled in `fullchain.pem`. Only `ssl_certificate` and `ssl_certificate_key` are needed.

The `include` line pulls in Certbot's recommended TLS protocols, ciphers, and HSTS — all set to Mozilla's intermediate compatibility level by default. `ssl_dhparam` loads a 4096-bit Diffie-Hellman parameters file that Certbot generates on first install. Both are created automatically when you run `certbot --nginx` or `certbot certonly`, and they're safe to share across all your server blocks.

---

### Step 3: Bludit-specific blocks

Bludit stores its content, user data, and workspace files in `/bl-content/` and its core in `/bl-kernel/`. These should never be directly accessible from the web. The admin panel lives at `/admin` — a virtual path that doesn't exist on disk and needs explicit routing. Save this as `bludit.conf` and include it from your server block:

```nginx
# bludit.conf — Bludit security and routing

location ^~ /bl-content/databases/  { deny all; }
location ^~ /bl-content/workspaces/ { deny all; }
location ^~ /bl-content/pages/      { deny all; }
location ~* ^/bl-kernel/.*\.php$    { deny all; }

# Admin area — no caching, body size for uploads, virtual-path routing
location /admin {
    expires 0;
    client_max_body_size 4M;
    # try_files is essential — /admin is a virtual path, not a real directory
    try_files $uri $uri/ /index.php$is_args$args;
}

# Expose the sitemap plugin's output at the standard URL
location = /sitemap.xml {
    try_files $uri /bl-content/workspaces/sitemap/sitemap.xml =404;
}
```

The `^~` prefix ensures these location blocks take priority over regex matches (like the PHP handler). `bl-content/databases/` contains your users and security keys, `bl-content/workspaces/` holds plugin data, and `bl-content/pages/` is where your markdown content lives.

The `/admin` block does three things: `expires 0` prevents browsers from caching admin pages, `client_max_body_size 4M` handles theme and plugin uploads without exposing a server-wide body size, and the `try_files` directive is **essential** — `/admin` is a virtual path Bludit resolves internally through its front controller. Without `try_files $uri $uri/ /index.php$is_args$args;`, Nginx looks for a directory that doesn't exist and returns a 404. With it, the request reaches Bludit's router and the admin panel loads correctly.

The `bl-kernel` line uses a **regex location** (`~*`) rather than `^~`, and the distinction matters. The official Bludit documentation ships with this rule:

```nginx
# ❌ Does NOT work — carried over from Apache syntax
location ^~ /bl-kernel/*.php { deny all; }
```

Here's the problem: `^~` creates a **prefix location** — it matches a literal URI path. Nginx does not interpret the `*` as a wildcard in prefix matches. So this rule sits waiting for a request to the exact path `/bl-kernel/*.php` (with an actual asterisk in the URL), which no browser or bot will ever send. Any real PHP file under `/bl-kernel/` — say, `/bl-kernel/admin.php` or `/bl-kernel/helpers/text.php` — sails right past it, matched instead by the PHP handler.

This syntax was likely carried over from Apache's `mod_rewrite`, where regex patterns work inside rewrite rules. Nginx prefix locations don't evaluate patterns — they match strings. For pattern matching against the request URI, you need a regex location:

```nginx
# ✅ Correct — regex location evaluates the pattern against every request URI
location ~* ^/bl-kernel/.*\.php$ { deny all; }
```

Breaking it down:

* `~*` — Case-insensitive regex match. The request URI is tested against the pattern that follows.
* `^/bl-kernel/` — The URI must begin with `/bl-kernel/`.
* `.*` — Match zero or more characters in between, covering subdirectories like `/bl-kernel/helpers/` or `/bl-kernel/admin/controllers/`.
* `\.php$` — A literal dot followed by `php` at the end of the string. The backslash escapes the dot so it doesn't match any character.

This blocks direct web access to any `.php` file anywhere under `/bl-kernel/` — at the root, nested in subdirectories, anywhere. The `^~` prefix locations for the `bl-content` directories remain unchanged because those are correctly matching directories by literal prefix — no wildcards needed.

The sitemap block uses `try_files` rather than `alias` — it tries the standard `/sitemap.xml` path first (in case you drop a static one in the document root), then falls back to the plugin's output inside the protected workspace directory. A `=404` at the end ensures a clean 404 instead of an internal redirect loop if neither exists.

<!-- pagebreak -->

### Step 4: General housekeeping (drop.conf)

These are sensible defaults to include in any Nginx server block:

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

# Deny hidden files (anything starting with a dot)
location ~ /\. {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Deny backup files ending with ~
location ~ ~$ {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}

# Deny common sensitive/config file extensions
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

# Quietly handle favicon.ico — serve it if it exists, otherwise return 204
location = /favicon.ico {
    access_log off;
    log_not_found off;
    try_files $uri =204;
}

# Handle robots.txt — Bludit doesn't generate one by default,
# but if you add a static file it'll be served
location = /robots.txt {
    try_files $uri /index.php;
}
```

The `botstop` zone referenced by the deny blocks is defined in `nginx.conf` at the `http { }` level — `limit_req_zone $binary_remote_addr zone=botstop:1m rate=1r/m;`. The full setup, including the either/or decision for sites that legitimately serve archives, lives in the [Securing Nginx and PHP](/securing-nginx-php/) guide. If you serve archive downloads, remove the archive deny block here and add the throttled archive location from that guide to `static.conf`.

The Let's Encrypt renewal path and `.well-known` locations are handled by `listen.conf` — a consolidated snippet that owns SSL, HSTS, and ACME renewal in one include. The [Securing Nginx and PHP](/securing-nginx-php/) guide covers the full setup. If you're using certbot for automated renewals, make sure the ACME challenge path is available on both port 80 and 443; without it, renewal fails silently at the next expiry.

---

### Step 5: Static file caching

Bludit serves most of its assets as static files — CSS, JS, fonts, images. Caching them aggressively at the Nginx level keeps your server snappy. Save as `static.conf`:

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

Missing static files now return a clean 404 through the named `@404static` location instead of falling through to Bludit's front controller — saving a PHP-FPM worker for every broken asset reference.

The `$webp_suffix` variable in the image block comes from a `map` defined in the [WebP guide](/serving-webp-without-a-wordpress-plugin-nginx-cli/) — when a `.webp` sibling exists it's served, and when it doesn't the request falls through to the original. On a site where you don't convert images at all, the map is harmless; you can drop `$uri$webp_suffix` and serve originals directly.

HSTS is repeated in every block because Nginx replaces parent `add_header` directives rather than merging them — the rationale is in the [Securing Nginx and PHP](/securing-nginx-php/) guide.

---

### Step 6: PHP-FPM configuration

A clean PHP handler for Bludit. Save as `php.conf`:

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

What each directive does:

* `try_files $uri =404;` — Prevents PHP from executing non-existent scripts. A request for `/wp-login.php` on a Bludit site returns 404 instead of passing it to PHP-FPM.
* `fastcgi_intercept_errors off;` — Lets Bludit handle its own error pages rather than Nginx intercepting them.
* The `fastcgi_params` include ships with your Nginx installation. If you set up PHP-FPM from scratch, make sure it contains `fastcgi_param SCRIPT_FILENAME $request_filename;` — some minimal distributions omit it.

If your Nginx installation ships a `fastcgi.conf` file (common on Debian/Ubuntu builds), use it instead of `fastcgi_params` — it includes the full set of expected CGI variables like `SCRIPT_FILENAME`, `HTTP_HOST`, and `HTTPS`. Installations from the official nginx.org APT repository typically only include `fastcgi_params`. That's fine — just make sure your PHP handler provides the equivalent variables, especially `SCRIPT_FILENAME` and `HTTP_HOST`. The rest of the variables in `fastcgi.conf` are typically legacy.

The connection and rate limits draw on zones defined in `nginx.conf` — `limit_req_zone $binary_remote_addr zone=phpzone:1m rate=5r/s;` and `limit_conn_zone $binary_remote_addr zone=phplimit:1m;`. Both limits return 429 rather than the default 503, so fail2ban sees a consistent signal: 403 for forbidden paths, 429 for rate or connection abuse.

What's covered so far is Nginx-level protection — blocking direct access to internal directories and sensitive files. For PHP-level hardening (`open_basedir` restrictions, per-site PHP-FPM pools, and filesystem ACLs that isolate the runtime), see the [Securing Nginx and PHP](/securing-nginx-php/) guide. It picks up where this article leaves off — the server block is locked down, now lock down the PHP process itself.

<!-- pagebreak -->

### Step 7: Putting it all together

Here's the complete server block with everything included. The `listen.conf` snippet consolidates SSL, HSTS, and ACME renewal — covered in detail in the [Securing Nginx and PHP](/securing-nginx-php/) guide:

```nginx
server {
    include snippets/listen.conf;
    server_name mysite.com;

    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    root /var/www/mysite.com/public_html;

    access_log /var/log/nginx/mysite.access.log combined if=$log_ip;
    error_log /var/log/nginx/mysite.error.log;

    # --- Bludit-specific blocks ---
    include snippets/bludit.conf;

    # --- Bludit front controller ---
    location / {
        try_files $uri $uri/ /index.php$is_args$args;
    }

    # --- Housekeeping ---
    include snippets/drop.conf;

    # --- Static caching ---
    include snippets/static.conf;

    # --- PHP processing ---
    include snippets/php.conf;
}
```

The sitemap is handled inside `bludit.conf` (see Step 3), so there's no separate block needed in the server config. The `client_max_body_size` lives in the `/admin` location inside `bludit.conf` — scoped to where uploads actually happen.

---

### Step 8: Redirect www to non-www (and HTTP to HTTPS)

```nginx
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

# Also redirect plain HTTP to HTTPS
server {
    listen 80;
    listen [::]:80;
    server_name mysite.com www.mysite.com;
    return 301 https://mysite.com$request_uri;
}
```

---

### Step 9: Run the Bludit installer

Visit `https://mysite.com` and Bludit's installer will walk you through setting up an admin user. No database credentials needed — it's all flat files from here.

---

### Optional: Behind Cloudflare

If you use Cloudflare, you'll want to restore real visitor IPs so your access logs and any IP-based features see the actual client, not Cloudflare's proxy addresses. The full setup — real-IP module configuration, IP range auto-updates, and the `$binary_remote_addr` vs `$realip_remote_addr` distinction for rate limiting — is covered in the [Cloudflare Real IP with Nginx](/cloudflare-real-ip-nginx/) guide.

That's it. Bludit is now running behind Nginx with sensible security defaults, clean URLs, and aggressive static caching — all with flat files and no database.
