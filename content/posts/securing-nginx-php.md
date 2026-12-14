---
title: "Securing Nginx and PHP"
date: "2026-05-11 20:14:29"
summary: "A practical guide to hardening Nginx and PHP-FPM on a single-admin server: user separation, SSH key authentication, connection limits, rate limiting, and PHP configuration defaults that won't get you compromised."
category: "security"
tags: [nginx,php-fpm,hardening]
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
      text: "Hard-deny added for archive extensions (`zip`, `tar`, `gz`, `tgz`, `bz2`, `tbz2`, `xz`, `7z`, `rar`) following an archive-probe burst that exhausted PHP-FPM workers. Added `sql`, `war`, `jar` to the sensitive-extension deny list. Documented the either/or decision for sites that legitimately serve archives. Added `limit_conn_status 429` to the PHP handler so connection-limit rejections feed fail2ban consistently. Honeypot deny patterns synced to match."
    - date: "2026-06-07"
      text: "Restructured around the modular snippet approach. Added `listen.conf` section — consolidated SSL, HSTS, and ACME renewal in one include that always runs first. Added `honeypot.conf` section — combined deny patterns for the HTTPS catch-all server block. Updated `drop.conf` to reflect that ACME paths moved to `listen.conf`. Updated WordPress blocks to match current production `wp.conf`: renamed from `wp_security.conf`, added explicit `try_files` to `/wp-admin`, bumped `client_max_body_size` to 16M with php.ini matching note, expanded sensitive-file deny list. Removed `ssl_trusted_certificate` — Let's Encrypt phased out OCSP stapling. `client_max_body_size` now scoped to admin location blocks, not server-wide. Bumped Nginx to 1.31.1, fixed all root-relative links."
    - date: "2026-05-26"
      text: "Added database security hygiene note — per-site MySQL users scoped to a single database as the complement to `open_basedir` filesystem isolation."
    - date: "2026-05-21"
      text: "Production audit — synced stack versions. Added `open_basedir` restriction, `botstop` rate-limiting pattern, `tfstate`/`tfvars` to sensitive extension list, `client_max_body_size` to `/wp-admin` location."
---

This guide assumes you've already locked down SSH. If you haven't, start with [Hardening SSH on Linux](/hardening-ssh/) — you can't secure your web stack if anyone can guess your root password.

**SSL-first, always.**  Every configuration on this site assumes HTTPS. There are no mixed HTTP/HTTPS server blocks, no dual-listening for cleartext and encrypted traffic on the same domain. A single port 80 catch-all redirects everything to HTTPS — covered in the [Let's Encrypt guide](/letsencrypt-certbot-without-nginx-plugin/). Browsers now default to HTTPS in the address bar. HSTS tells them to never even attempt an unencrypted connection. Mixed content blocks are a non-issue because there's no HTTP path to serve content from. If you're still running plaintext in 2026, the security configuration here won't help you — start with SSL, then harden everything else around it.

---

### The modular snippet approach

Every Nginx configuration on this site follows the same pattern: a handful of small, single-purpose snippets included in every server block. Each snippet owns one concern. When you update a security rule, you change one file and it propagates everywhere. Here's what the include structure looks like in production:

```nginx
server {
    include snippets/listen.conf;      # SSL, HSTS, ACME — always first
    server_name example.com;

    ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    root /home/username/www/example.com/public_html;

    include snippets/wp.conf;          # CMS-specific security and routing
    include snippets/wp-installed.conf;

    location / {
        try_files $uri $uri/ /index.php$is_args$args;
    }

    include snippets/drop.conf;        # Housekeeping: hidden files, backups
    include snippets/static.conf;      # Asset caching
    include snippets/php.conf;         # PHP handler with rate and connection limits
}
```

The order matters. This guide walks through each snippet: what it does, why it's structured that way, and how to adapt it for your own stack. The WordPress and Bludit installation guides reproduce the CMS-specific snippets in full; this guide covers the shared infrastructure that every site uses.

---

### listen.conf — SSL, HSTS, and ACME in one include

`listen.conf` is the first include in every server block. It consolidates everything related to how Nginx accepts connections — interfaces, TLS settings, HSTS, and the ACME renewal path — into one file. When you change an SSL policy, you change it once:

```nginx
# listen.conf — SSL, HSTS, ACME — always included first

listen 443 ssl;
listen [::]:443 ssl;

include /etc/letsencrypt/options-ssl-nginx.conf;
ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;

# Let's Encrypt renewal — must be available on both port 80 and 443
location ^~ /.well-known/acme-challenge/ {
    root /usr/share/nginx/html;
    allow all;
}

# Automated probes that should never 404
location = /.well-known/traffic-advice { return 204; }
location = /.well-known/tdmrep.json    { return 204; }
```

The `^~` modifier on the ACME location guarantees it takes priority over regex matches like the PHP handler. Without it, a request for `/.well-known/acme-challenge/` on a site with a `location ~ \.php$` handler could get swallowed by the regex before reaching the ACME block. On port 80, where there are no regex competitors, a plain prefix location in the HTTP catch-all is sufficient — but on port 443, `^~` is necessary.

The `ssl_trusted_certificate` directive is deliberately absent. Let's Encrypt phased out OCSP stapling in 2025, and the chain certificate is already bundled in `fullchain.pem`. Only `ssl_certificate` and `ssl_certificate_key` are needed.

**HSTS and add_header replacement:**  nginx replaces parent `add_header` directives when a child location block uses `add_header` for its own purposes — it doesn't merge. If you have a `location` that sets caching headers, repeat the HSTS line there. Otherwise those responses go out without `Strict-Transport-Security`. The `static.conf` snippet later in this guide shows this pattern in practice.

---

### Nginx Configuration

Keepalive timeout. The default 65 seconds is generous. Lower it to reduce the number of idle connections during traffic spikes:

```nginx
keepalive_timeout 15s;
```

Client body size. The default is 1M. Increase it only where uploads are expected — in the `/wp-admin` or `/admin` location block where file uploads actually happen, not globally in the server block. Nginx buffers request bodies to disk, and a large `client_max_body_size` applied server-wide combined with many connections can exhaust disk space during an attack:

```nginx
# In the CMS-specific snippet — scoped to the admin area
location /wp-admin {
    expires 0;
    client_max_body_size 16M;
    try_files $uri $uri/ /index.php$is_args$args;
}
```

Whatever you set here, match it in `php.ini`: `upload_max_filesize` should equal the Nginx limit, and `post_max_size` should be a couple megabytes larger to accommodate the rest of the form data. A mismatch means either Nginx rejects the upload before PHP sees it, or PHP accepts body payloads that Nginx already dropped.

Deny hidden files and backup files. These belong in every server block — saved as `drop.conf`:

```nginx
# drop.conf — housekeeping for every site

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

# Deny vim/text-editor backup files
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

# Archives and compressed dumps — hard-deny on this server; no public download
# path exists. If your site serves archives, remove this block and use the
# throttled archive location in static.conf instead (see the either/or below).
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

# Handle robots.txt
location = /robots.txt {
    try_files $uri /index.php;
}
```

The hidden-files rule is broader than just blocking `.htaccess` — it covers `.git`, `.env`, and any other dot-file that might leak information. The extension list includes `tfstate` and `tfvars` for Terraform users, plus `sql`, `war`, and `jar` for database dumps and deployable archives. The archive line is the one decision in this file rather than a fixed rule: this server never serves archives publicly, so it hard-denies them. If yours does, remove that block and use the throttled archive location from the either/or section below instead. The reason hard-deny is the default is that once archive extensions are denied outright, compressed sensitive files stop being a special case — `config.sql.zip` ends in `.zip`, so it's caught before its stem ever matters.

**Rate-limiting deny blocks:**  A bot that hits 20 blocked paths in 60 seconds gets a 403 on every single one, but each request still consumes a small amount of Nginx worker time. Adding a `limit_req` zone to your deny blocks drops excess requests before they even reach the location handler:

```nginx
# In http { }
limit_req_zone $binary_remote_addr zone=botstop:1m rate=1r/m;

# On each deny block
location ~ /\. {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}
```

One request per minute to any denied path. The first hit gets logged and dropped. The next 19 in the same minute get dropped silently at the rate-limit layer — Nginx never even evaluates the location block. This sits between Nginx's `deny all` (instant but stateless) and fail2ban (stateful but delayed by `findtime`/`maxretry` thresholds). For the full fail2ban + nftables integration, see the [fail2ban guide](/fail2ban-nftables-blacklists/).

**Archives: deny or throttle?**  Archive extensions deserve an explicit decision, because a scanner probing for `backup.zip` or `config.sql.gz` is looking for files that shouldn't be in a webroot to begin with. There are two defensible answers.

**If you never serve archives publicly — hard-deny.**  This is the right default for a CMS box. It gives every archive probe a 403, which feeds fail2ban directly, and it means a stray archive left in a webroot by a mistaken upload or a plugin backup can never be downloaded. The production `drop.conf` above uses this approach.

**If you do serve archives — throttle instead.**  A download page or a release mirror needs those extensions to work. Then the archive block belongs in `static.conf`, gated so a burst of probes can't exhaust PHP or bandwidth, and returning 429 so fail2ban tracks the abusers:

```nginx
# Archives — served, but throttled and never allowed to fall through to the CMS
location ~* \.(zip|tar|gz|tgz|bz2|tbz2|xz|7z)$ {
    limit_req zone=botstop burst=5 nodelay;
    limit_conn phplimit 2;
    limit_req_status 429;
    limit_conn_status 429;

    try_files $uri @404static;

    gzip off;
    sendfile on;
    tcp_nopush on;
    directio 4m;

    expires 7d;
    add_header Cache-Control "public";
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
}
```

Two cautions for the serve path. First, `static.conf` is usually included on every vhost, so this block affects every site — if only one site serves downloads, move it to a per-site `archives.conf` instead. Second, the serve path needs the compressed-sensitive deny in `drop.conf` after all, because `config.sql.zip` would otherwise match the archive serve block and be delivered:

```nginx
# Only needed if you serve archives: deny compressed sensitive files
location ~* \.(sql|bak|env|config|tfstate|tfvars|php)(\.(gz|zip|tar|tgz|bz2|tbz2|xz|7z))+$ {
    limit_req zone=botstop;
    limit_req_status 403;
    deny all;
    access_log off;
    log_not_found off;
}
```

If you went the hard-deny route, skip that last block — the plain archive deny already covers it.

Protect the PHP handler with try_files. Never pass a non-existent PHP file to the backend:

```nginx
location ~ \.php$ {
    try_files $uri =404;
    include fastcgi_params;
    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}
```

Without `try_files $uri =404;`, a request for `/uploads/avatar.png/index.php` could trick PHP into executing a file disguised as an image. With it, the request gets a 404 before PHP ever sees it.

---

### PHP Configuration

These go in your `php.ini` or PHP-FPM pool configuration:

Disable `cgi.fix_pathinfo`:

```ini
cgi.fix_pathinfo = 0
```

When enabled, PHP tries to guess which file you meant if the requested path doesn't exist. When disabled, it only executes the exact file requested. This works alongside the `try_files $uri =404;` rule in Nginx for defense in depth.

Restrict PHP's filesystem access with `open_basedir`:

```nginx
# In your PHP location block — via fastcgi_param
fastcgi_param PHP_ADMIN_VALUE "open_basedir=$document_root:/usr/share/php/:/var/www/tmp:/tmp";
```

`open_basedir` confines PHP to a whitelist of directories. Even if a compromised plugin tries to `file_get_contents('/etc/passwd')` or `include('/var/www/other-site/wp-config.php')`, PHP refuses the request at the engine level — before any application code runs. The paths above allow the site's document root, system PHP libraries (`/usr/share/php`), and temporary directories for uploads and sessions. On a server with multiple WordPress installs, this prevents a vulnerability in one site from reading files belonging to another.

Filesystem isolation is half the picture. Each site should also use its own database with a dedicated MySQL or MariaDB user — one that only has privileges on that database. If a compromised plugin gains the ability to execute arbitrary SQL, a shared database user with cross-database access means all your sites' tables are exposed. A per-site user scoped to a single database limits the blast radius to that one install.

Limit memory per script:

```ini
memory_limit = 64M
```

Set this low and raise it only as needed. Many CMS platforms can override this in their own configuration if you grant them the capability.

Hide errors from visitors:

```ini
display_errors = Off
log_errors = On
```

Errors on screen help during development but leak information in production. Log them instead and handle failures gracefully.

Match upload limits to Nginx:

```ini
post_max_size = 18M
upload_max_filesize = 16M
```

Keep `upload_max_filesize` equal to your Nginx `client_max_body_size`, and set `post_max_size` a couple megabytes higher to accommodate the rest of the form data. There's no point allowing PHP to accept 64M uploads if Nginx cuts the connection at 16M.

For the companion view — what happens when the vulnerability lives in PHP's engine rather than your configuration, and which layers contain the damage — see [PHP Defense in Depth After PHP2Shell](/php-defense-in-depth-after-php2shell/).

---

### PHP-FPM Process Tuning

PHP-FPM processes only handle one request at a time. The default pool configuration often allows far more children than a small VPS can support. In your FPM pool config (`www.conf` or similar):

```ini
pm = static
pm.max_children = 4
```

Start low and monitor. Each PHP process uses memory — 4 to 8 children is a reasonable starting point for a 1–2 GB VPS. Set `pm.max_requests` to recycle workers periodically (e.g., `500`) to guard against slow memory leaks.

<!-- pagebreak -->

### Connection Limiting in Nginx

PHP-FPM can't handle nearly as many concurrent requests as Nginx. Without limits, one aggressive user can exhaust your PHP pool and serve 502/504 errors to everyone else.

In your `nginx.conf`:

```nginx
limit_conn_zone $binary_remote_addr zone=phplimit:1m;
```

In your PHP location block (`php.conf`):

```nginx
# php.conf
location ~ \.php$ {
    try_files $uri =404;
    limit_req zone=phpzone burst=10 nodelay;
    limit_req_status 429;
    limit_conn phplimit 5;
    limit_conn_status 429;
    include fastcgi_params;
    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}
```

Both limits return 429 rather than the default 503. Fail2ban watches 403 for forbidden paths and 429 for rate or connection abuse — two clean metrics, no ambiguity. A 503 means "the server can't handle this right now," which can be true under legitimate load, so it's deliberately not a jailable signal.

This caps any single IP to 5 concurrent PHP requests. Legitimate users behind shared IPs (schools, offices) still get through while an attacker hammering your contact form gets throttled. Adjust the number up or down based on your traffic patterns.

---

### Rate Limiting

For endpoints that do expensive work — search, login forms, API endpoints — rate limiting prevents abuse. Define a zone in `nginx.conf`:

```nginx
limit_req_zone $binary_remote_addr zone=searchlimit:10m rate=1r/s;
```

Apply it to a specific location:

```nginx
location /search {
    limit_req zone=searchlimit burst=3 nodelay;
    try_files $uri /index.php$is_args$args;
}
```

This allows one search request per second with a burst of 3. For more on this, see [Preventing Search Overload](/prevent-search-overload/).

---

### WordPress-Specific Blocks

If you run WordPress, these rules go in `wp.conf` — a CMS-specific snippet included before the general `location ~ \.php$` handler. Nginx processes regex locations in order, and the first match wins:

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

# Admin area — no caching, body size for uploads, explicit routing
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

`wp-config.php` contains your database credentials. `readme.html` leaks your WordPress version. `license.txt` confirms you're running WordPress. WordPress does attempt to protect these internally, but by the time the request reaches PHP it has already consumed a PHP-FPM worker, spun up the WordPress bootstrap, and burned CPU cycles just to return a 403. Letting Nginx drop the request before PHP ever sees it saves that overhead — and during a bot swarm hammering `/wp-config.php`, that adds up fast.

The `/wp-admin` block does three things: `expires 0` prevents browsers from caching admin pages, `client_max_body_size 16M` scopes uploads to where they actually happen, and the explicit `try_files` with `$is_args$args` preserves query strings through the internal redirect — essential for plugin pages with long query strings.

For sites where WordPress is already installed, also block the setup-config installer. Save as `wp-installed.conf`:

```nginx
# wp-installed.conf
location = /wp-admin/setup-config.php {
    deny all;
    access_log off;
    log_not_found off;
}
```

These blocks are the essentials. For the full production `wp.conf` — including sitemap caching rules, static caching, rate limiting, and PHP-FPM tuning — see the [WordPress on Nginx installation guide](/installing-wordpress-on-nginx/).

---

### honeypot.conf — the catch-all HTTPS server block

Every request that doesn't match a defined `server_name` lands in the catch-all. Rather than letting these silently accumulate in your error log, a dedicated snippet denies the same patterns as `drop.conf`, `wp.conf`, and `bludit.conf` — but without rate limiting, since these requests are already being dropped:

```nginx
# honeypot.conf — deny patterns for the HTTPS catch-all
# No limit_req — these requests are already in the noise

# drop.conf patterns
location ~* /cgi-bin/                                     { deny all; }
location ~* \.(yml|yaml|tfstate|tfvars|config|env|bak|swp|dist|sql|war|jar)$ { deny all; }
location ~* \.(zip|tar|gz|tgz|bz2|tbz2|xz|7z|rar)$        { deny all; }
location ~ /\.                                             { deny all; }
location ~ ~$                                              { deny all; }

# wp.conf patterns
location ~* ^/(wp-config\.php|wp-settings\.php|wp-mail\.php|readme\.html|license\.txt) { deny all; }
location ~* ^/wp-content/uploads/.*\.php$                  { deny all; }
location = /xmlrpc.php                                     { deny all; }
location = /wp-admin                                        { deny all; }
location ~* ^/wp-admin/                                     { deny all; }

# bludit.conf patterns
location ^~ /bl-content/databases/                         { deny all; }
location ^~ /bl-content/workspaces/                        { deny all; }
location ^~ /bl-content/pages/                             { deny all; }
location ~* ^/bl-kernel/.*\.php$                            { deny all; }

# Everything else — silent close
location / {
    return 444;
}
```

Included in the HTTPS catch-all server block (`server_name _;`), this logs every unmatched request separately for fail2ban to watch, then silently closes the connection. Bots that probe random hostnames never reach a real site. The [fail2ban guide](/fail2ban-nftables-blacklists/) covers the catch-all integration — the `nginx-forbidden` jail watches this log and bans repeat offenders at the firewall.

---

### Further Reading

* [Nginx Documentation](https://nginx.org/en/docs/)
* [PHP Security Manual](https://www.php.net/manual/en/security.php)
* [Installing WordPress on Nginx](/installing-wordpress-on-nginx/) — full production configuration with `wp.conf`, static caching, and rate limiting
* [Installing Bludit on Nginx](/installing-bludit-on-nginx/) — equivalent configuration for the flat-file CMS
* [MySQL Security](https://dev.mysql.com/doc/refman/en/security.html) and [MariaDB Security](https://mariadb.com/docs/server/security/) — official documentation for database-level hardening
