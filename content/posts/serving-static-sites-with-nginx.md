---
title: "Serving Static Sites with Nginx"
date: "2026-05-11 20:54:51"
summary: "Nginx is at its fastest when there's no backend to talk to. A complete guide to serving static sites — clean URLs, pre-compressed assets, aggressive caching, and security headers you can actually lock down."
category: "nginx"
tags: [nginx,ssl,performance]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. Each configuration is audited for production stability and modern security standards."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    compatibility: "Compatibility:**  Tested against current stable releases. While optimized for the stack above, core logic remains relevant for Nginx 1.26+."
    updates:
    - date: "2026-11-25"
      text: "Synced housekeeping blocks with production `drop.conf` — added `sql`, `war`, `jar` to the sensitive-extension deny list and archive hard-deny. Fixed the multi-line CSP (Nginx concatenates string literals without adding spaces) and tightened `img-src` to `'self'`. Removed `X-Frame-Options` in favor of CSP `frame-ancestors 'none'` and dropped `preload` from HSTS to match production. Corrected HTML caching to `no-cache` (7-day caching on HTML serves stale pages after deploys). Added the `^~` modifier to the ACME location and documented that it lives in `listen.conf` in production. Reordered the full config so denies precede static serves."
    - date: "2026-05-21"
      text: "Production audit — bumped Nginx to 1.30.1. Added `.well-known/traffic-advice` and `tdmrep.json` exceptions to the housekeeping block to prevent Chrome and AI crawler probes from generating 404 noise. Added `tfstate` and `tfvars` to the sensitive extension deny list. Added cross-link to the Securing Nginx and PHP guide for the full `drop.conf` with rate-limited deny blocks."
---

If your site is built with Hugo, Jekyll, Eleventy, Astro, or just plain HTML and CSS, you don't need PHP, you don't need a database, and you definitely don't need a 300MB WordPress install. Nginx serving static files is what it was built to do — and it does it at a scale that most CMS setups will never touch.

**Who this is for**

* **Static site generators:**  Hugo, Jekyll, Eleventy, Astro, Zola, Pelican, Gatsby, Next.js (static export)
* **Frontend framework builds:**  Bootstrap, Tailwind CSS, Bulma, or any hand-rolled HTML/CSS/JS
* **Use cases:**  landing pages, documentation, portfolios, personal blogs, brochure sites, "coming soon" pages — anything that doesn't need server-side logic

**The appeal**

A static site has no PHP-FPM pool to exhaust, no database to overwhelm, no login panels to brute-force. The attack surface is the filesystem and Nginx itself — both of which are battle-tested. Caching is trivially aggressive because there are no logged-in users to accommodate, no sessions to track, and no dynamically-generated pages that might serve stale content. The same server that struggles under a modest WordPress traffic spike can serve a static site to tens of thousands of concurrent visitors without breaking a sweat.

---

### Step 1: The minimal server block

This is the entire configuration for a static site:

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
    index index.html;

    access_log /var/log/nginx/mysite.access.log;
    error_log /var/log/nginx/mysite.error.log;

    location / {
        try_files $uri $uri/ =404;
    }
}
```

That's it. No FastCGI, no proxy_pass, no PHP handler. Point `root` at your build output directory and Nginx handles the rest.

Compare this to a typical CMS server block — no `fastcgi_pass`, no `limit_conn` for PHP, no `client_max_body_size` for uploads, no database connection overhead per request. Each request is a filesystem lookup and a `sendfile()` call.

---

### Step 2: Clean URLs — drop the .html extension

Most static site generators produce pages as `about.html`, `contact.html`, and so on. You probably want visitors to see `/about/` instead of `/about.html`. Nginx can do this with one line:

```nginx
location / {
    try_files $uri $uri.html $uri/ =404;
}
```

Now a request for `/about` looks for `about.html` and serves it transparently. The browser never sees the `.html` extension.

If your generator outputs clean directories instead (`/about/index.html`), use:

```nginx
location / {
    try_files $uri $uri/ =404;
}
```

The trailing `$uri/` catches directory-index requests — `/about/` looks for `/about/index.html` automatically.

---

### Step 2.5: Block anything that isn't a GET or HEAD request

A static site has no forms, no API endpoints, no comment submissions — nothing on the server knows what to do with a POST, PUT, PATCH, or DELETE. You can reject those methods at the door rather than letting Nginx silently serve a file in response to a malformed request:

```nginx
location / {
    if ($request_method !~ ^(GET|HEAD)$) {
        return 405;
    }
    try_files $uri $uri.html $uri/ =404;
}
```

A `405 Method Not Allowed` is the correct HTTP response here — it tells the client "I understood what you asked for, but this server doesn't do that." The usual "if is evil" warning doesn't apply: `return` inside `if` is one of the two directives that are safe there. Compare this to a CMS setup, where POST requests to `index.php` are expected (login forms, search, comments) and a blanket method restriction would break the site. For a static site, there's nothing to break — and blocking non-read methods reduces the attack surface further.

---

### Step 3: Compress everything ahead of time

Nginx can compress responses on the fly with `gzip on`, but for a static site you can do better: pre-compress your files during the build step and let Nginx serve the compressed versions directly. No CPU spent per request.

During your build, generate `.gz` versions of your text-based assets — most static site generators and bundlers can do this automatically. Then enable:

```nginx
gzip_static on;
```

When a browser requests `style.css` and sends `Accept-Encoding: gzip`, Nginx looks for `style.css.gz` on disk and serves it directly — matching the original's headers and mimetype. Note that `gzip_static` is triggered by the URI, so a hard-deny on `.gz` elsewhere doesn't interfere — the client never requests `style.css.gz` directly, Nginx resolves it internally.

If you've compiled Nginx with the Brotli module, you can serve pre-compressed `.br` files the same way:

```nginx
brotli_static on;
```

Brotli typically produces 15–20% smaller files than gzip at the same compression level. Modern browsers have supported it since 2017, and the module ships in the standard Nginx package for most current distributions.

---

### Step 4: Aggressive caching

Static sites have a superpower: assets that change get new filenames. Most build tools append a content hash — `main.a1b2c3d.js` — so when the content changes, the filename changes too. That means you can cache hashed assets indefinitely without worrying about stale content.

```nginx
# Hashed assets — immutable, cache forever
location ~* \.[a-f0-9]{8,}\.(js|css|png|jpg|jpeg|gif|ico|webp|svg|woff2|woff)$ {
    expires max;
    add_header Cache-Control "public, immutable";
}

# Non-hashed but still static — cache with revalidation
location ~* \.(png|jpg|jpeg|gif|ico|webp|woff2|woff|ttf|svg)$ {
    expires 30d;
    add_header Cache-Control "public, no-transform";
}

location ~* \.(css|js|xml|txt)$ {
    expires 7d;
    add_header Cache-Control "public, must-revalidate";
}

# HTML is the one thing that changes between deploys — always revalidate
location ~* \.html$ {
    expires -1;
    add_header Cache-Control "no-cache";
}
```

The first block catches hashed filenames — `immutable` tells the browser "this file will never change, don't even ask." The second and third cover non-hashed assets with shorter durations and revalidation. HTML gets `no-cache` rather than a fixed lifetime, because it's the file that actually changes when you deploy — a seven-day cache on `index.html` means visitors keep seeing your old homepage for a week after every publish.

If your build pipeline hashes everything (recommended), you can simplify to just the first block plus the HTML rule.

<!-- pagebreak -->

### Step 5: Security headers — go harder

Without dynamic content, you can lock things down more aggressively than a CMS ever could:

```nginx
# HSTS — tell browsers to never use HTTP for this domain
add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;

# Prevent MIME-type sniffing
add_header X-Content-Type-Options "nosniff" always;

# Content Security Policy — one line, because Nginx concatenates string
# literals without adding spaces between them
add_header Content-Security-Policy "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';" always;
```

Two things to note. First, the CSP is one long line because Nginx joins adjacent string literals with no separator — a "pretty" multi-line CSP produces a broken header. Second, `frame-ancestors 'none'` in the CSP replaces the older `X-Frame-Options: DENY` header for every browser that matters; the CSP directive is the modern mechanism. If you load images from a CDN, add that host to `img-src` instead of opening it to all of HTTPS.

Contrast this with a CMS: you'd need `'unsafe-inline'` for scripts, external font sources, third-party embed allowances, and whitelists for plugins. A static site you control end-to-end gets a tighter CSP by default. The `'unsafe-inline'` on `style-src` is the one deliberate exception — many generators inline critical CSS on first paint. If yours doesn't, drop it and use a hash or nonce for the inline styles you keep.

---

### Step 6: Custom error pages

No PHP means error pages are just static HTML files — dead simple:

```nginx
error_page 404 /404.html;
error_page 500 502 503 504 /50x.html;

# Serve the 50x page from a fixed location so it still works
# if the site root becomes unavailable
location = /50x.html {
    root /usr/share/nginx/html;
}
```

Most static site generators can produce pretty error pages during the build. Drop them in your output directory and you're done.

---

### Step 7: Directory listings (optional)

If you're using Nginx to serve a file repository, doc archive, or download directory, you can turn on directory listings instead of requiring an index file:

```nginx
location /downloads {
    autoindex on;
    autoindex_exact_size off;  # Show human-readable sizes (KB, MB)
    autoindex_localtime on;    # Show local time instead of UTC
}
```

For everything else, leave `autoindex off` (the default).

---

### Step 8: Housekeeping

The same `drop.conf` rules from any other Nginx setup still apply. Even without PHP, you don't want hidden files, backup artifacts, or config files exposed through the web server. One static-site difference: `robots.txt` is a real file, not something a CMS generates, so it's served or 404s directly.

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

# Deny sensitive/config file extensions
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

# Serve a static robots.txt if it exists
location = /robots.txt {
    try_files $uri =404;
}
```

The `botstop` zone is defined in `nginx.conf` at the `http { }` level — `limit_req_zone $binary_remote_addr zone=botstop:1m rate=1r/m;`. Order is load-bearing: the deny regexes must appear before the caching regexes from Step 4, because Nginx evaluates regex locations in file order and the first match wins. A hidden file like `.secret.svg` matches both the hidden-file deny and the image serve block — if the serve block comes first, the file is served with cache headers instead of denied.

The `.well-known/acme-challenge` path and the automated-probe exceptions live in `listen.conf` in production — a consolidated snippet that owns SSL, HSTS, and ACME renewal, always included first. The [Securing Nginx and PHP](/securing-nginx-php/) guide covers the full setup. If you're running a standalone example without the modular snippets, add them with the `^~` modifier so a regex location can't swallow them:

```nginx
location ^~ /.well-known/acme-challenge/ {
    root /usr/share/nginx/html;
    allow all;
}

location = /.well-known/traffic-advice { return 204; }
location = /.well-known/tdmrep.json    { return 204; }
```

The `^~` matters here because the hidden-file deny (`location ~ /\.`) would otherwise match `/.well-known/...` and block the renewal challenge.

The `traffic-advice` and `tdmrep.json` exceptions respond to automated probes from Chrome (performance optimization hints) and AI crawlers (EU AI Act training opt-out) with a silent `204 No Content`. Without these, each probe produces a 404 that fills your access log with noise. The extension list includes `tfstate` and `tfvars` for Terraform users — if your build pipeline pulls infrastructure-as-code into the output directory, those files expose your cloud configuration.

For the complete `drop.conf` with the `botstop` zone and additional hardening, see the [Securing Nginx and PHP](/securing-nginx-php/) guide. The deny rules themselves are identical whether you're serving a static site or a CMS — the only difference is a static site has no PHP handler for a bot to fall through to, so the denies are pure insurance.

---

### Step 9: Redirect www to non-www (and HTTP to HTTPS)

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name mysite.com www.mysite.com;
    return 301 https://mysite.com$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name www.mysite.com;

    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    return 301 https://mysite.com$request_uri;
}
```

---

### Step 10: Deploying your static site

Most static site workflows end with a folder of files that need to land on your server. `rsync` is the simplest approach:

```bash
rsync -avz --delete ./public/ user@mysite.com:/var/www/mysite.com/public_html/
```

The `--delete` flag removes files on the server that no longer exist in your build — keeps things clean. For production, wrap this in a script, a Makefile, or a CI/CD pipeline (GitHub Actions, GitLab CI, etc.) that runs on every push to `main`.

<!-- pagebreak -->

### The Full Configuration

Here's everything together. Note the include order — denies before serves — which is the part that makes the whole thing safe:

```nginx
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name mysite.com;

    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    root /var/www/mysite.com/public_html;
    index index.html;

    access_log /var/log/nginx/mysite.access.log;
    error_log /var/log/nginx/mysite.error.log;

    server_tokens off;

    # Security headers
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Content-Security-Policy "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';" always;

    # Pre-compressed assets
    gzip_static on;

    # Let's Encrypt renewal
    location ^~ /.well-known/acme-challenge/ {
        root /usr/share/nginx/html;
        allow all;
    }

    # Automated probes
    location = /.well-known/traffic-advice { return 204; }
    location = /.well-known/tdmrep.json    { return 204; }

    # Clean URLs — drop .html extension, read-only methods only
    location / {
        if ($request_method !~ ^(GET|HEAD)$) {
            return 405;
        }
        try_files $uri $uri.html $uri/ =404;
    }

    # --- Denies before serves (regex order matters) ---
    location ~* /cgi-bin/ {
        limit_req zone=botstop;
        limit_req_status 403;
        deny all;
        access_log off;
        log_not_found off;
    }

    location ~ /\. {
        limit_req zone=botstop;
        limit_req_status 403;
        deny all;
        access_log off;
        log_not_found off;
    }

    location ~ ~$ {
        limit_req zone=botstop;
        limit_req_status 403;
        deny all;
        access_log off;
        log_not_found off;
    }

    location ~* \.(yml|yaml|tfstate|tfvars|config|env|bak|swp|dist|sql|war|jar)$ {
        limit_req zone=botstop;
        limit_req_status 403;
        deny all;
        access_log off;
        log_not_found off;
    }

    location ~* \.(zip|tar|gz|tgz|bz2|tbz2|xz|7z|rar)$ {
        limit_req zone=botstop;
        limit_req_status 403;
        deny all;
        access_log off;
        log_not_found off;
    }

    location = /favicon.ico {
        access_log off;
        log_not_found off;
        try_files $uri =204;
    }

    location = /robots.txt {
        try_files $uri =404;
    }

    # --- Static serving with cache headers ---
    location ~* \.[a-f0-9]{8,}\.(js|css|png|jpg|jpeg|gif|ico|webp|svg|woff2|woff)$ {
        expires max;
        add_header Cache-Control "public, immutable";
    }

    location ~* \.(png|jpg|jpeg|gif|ico|webp|woff2|woff|ttf|svg)$ {
        expires 30d;
        add_header Cache-Control "public, no-transform";
    }

    location ~* \.(css|js|xml|txt)$ {
        expires 7d;
        add_header Cache-Control "public, must-revalidate";
    }

    location ~* \.html$ {
        expires -1;
        add_header Cache-Control "no-cache";
    }

    # Custom error pages
    error_page 404 /404.html;
    error_page 500 502 503 504 /50x.html;

    location = /50x.html {
        root /usr/share/nginx/html;
    }
}
```

No PHP. No database. No CMS updates. Just Nginx doing what it's always been best at — serving files fast, securely, and without drama.
