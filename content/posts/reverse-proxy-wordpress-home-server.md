---
title: "Reverse Proxying WordPress from a Home Server"
date: "2026-06-02 06:43:30"
summary: "Serve a WordPress site from a home server through a lightweight VPS proxy — static assets mirrored to the VPS disk, dynamic requests proxied over Tailscale, and every database query running at local NVMe latency. A playground project that turned out well enough to document."
category: "nginx"
tags: [nginx,wordpress,performance,cloudflare]
audit:
    summary: "This guide documents a reverse proxy architecture that serves a WordPress site from a home server through a lightweight VPS proxy, with static assets mirrored to the VPS disk and dynamic requests proxied over Tailscale's WireGuard mesh."
    lastAudit: "June 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "The proxy architecture works on any Nginx 1.18+ build with the standard `ngx_http_proxy_module`. Tailscale is available for Linux, macOS, Windows, and FreeBSD. The rsync mirror pattern is filesystem-agnostic. The home server's stack — nginx, PHP-FPM, MariaDB — follows the same configuration patterns as the standalone [WordPress on Nginx guide](/installing-wordpress-on-nginx/)."
    updates:
    - date: "2026-06-11"
      text: "Added upstream block with `keepalive` directives to the VPS proxy configuration, eliminating TCP handshake overhead inside the WireGuard tunnel on repeated proxied requests. Updated `proxy_pass` targets to use the named upstream pool. Added `proxy_http_version 1.1` and `proxy_set_header Connection \"\"` to both proxy location blocks with an explanation of why HTTP/1.0 defaults prevent connection reuse."
    - date: "2026-05-29"
      text: "Initial publication — reverse proxy architecture for serving WordPress from a home server through a VPS proxy. Covers Tailscale network setup, static asset mirroring with rsync, proxy nginx configuration with HSTS-aware location blocks, backend WordPress HTTPS awareness, Cloudflare transparent edge integration, and a decision matrix for when the architecture makes sense. Cross-linked to Cloudflare Edge Configuration, WordPress on Nginx, WP-CLI, Securing Nginx and PHP, and fail2ban guides."
---

I have an older Ryzen 5 3600 with 64 GB of RAM and NVMe storage sitting in the basement. I also have a Linode VPS with 1 vCPU and 2 GB of RAM — modest by cloud standards, but plenty for what it needs to do for my use case. The basement machine is bored, and I wanted to see what happened when a WordPress site had access to real hardware instead of shared CPU credits.

To be clear: this is a playground project. My production sites live on the VPS, where they benefit from redundant power, multiple network uplinks, and a data center SLA. That VPS — 1 vCPU, 2 GB of RAM — handles the full stack just fine with the right tuning. But the experiment answers a different question: what if the VPS didn't have to run PHP or MariaDB at all? Strip it down to nginx, rsync, and a Tailscale client, and even a $5 Linode Nanode with 1 GB of RAM could do the job. The home server is for experimenting. The architecture turned out well enough to document, and the principles apply whether you're tinkering or building something you intend to serve real traffic to. Just know the difference between a weekend project and a production workload before you point a domain at your basement.

The architecture puts the entire PHP stack — nginx, PHP-FPM, MariaDB — on the home server. The VPS acts as a reverse proxy. Static assets are mirrored to the VPS via rsync so they never touch the home connection. Every database query runs at local NVMe latency. The only thing crossing the internet is a single HTTP request and its response, encrypted over Tailscale's WireGuard mesh.

**What you need**

* A VPS with a public IP — Linode, Vultr, DigitalOcean, any provider works. The smallest plan is plenty
* A home server or powerful desktop running Linux — the architecture assumes nginx, PHP-FPM, and MariaDB on the backend
* Tailscale installed on both machines — free for personal use, creates a WireGuard mesh network between them
* A domain name pointed to the VPS, with SSL certificates via Let's Encrypt
* SSH key access to both machines

If you're already running Cloudflare in front of the VPS, the [Cloudflare Edge Configuration](/cloudflare-edge-configuration/) guide covers the transparent proxy setup — this article assumes Cloudflare is already in place or that you'll add it later. Either way, the architecture works the same.

---

### The architecture

```text
Browser
  ↓
Cloudflare (transparent edge — DDoS shield, CDN cache)
  ↓
Linode VPS (1 vCPU, 2GB RAM, SSD)
  ├── Static assets: served from local disk (rsync mirror)
  └── Dynamic requests: proxied over Tailscale
        ↓
      Home Server (Ryzen, 64GB RAM, NVMe)
        ├── nginx (HTTP only — Tailscale encrypts)
        ├── PHP-FPM (static pool, JIT enabled)
        └── MariaDB (buffer pool tuned for available RAM)
```

One request, one WAN hop. The browser hits Linode. Static files — images, CSS, JavaScript, fonts — return instantly from Linode's disk, no home connection involved. PHP requests make exactly one round-trip over Tailscale to the home server. MariaDB never leaves NVMe — PHP talks to it at localhost latency. That's the entire architecture.

---

### Why proxy the request and not the query

The naive approach — keep PHP-FPM on the VPS, connect to a remote MariaDB on the home server over Tailscale — fails under real load. A single WordPress page issues 30 to 50 database queries. That's 30 to 50 round trips over the internet, each one paying WireGuard encryption overhead, ISP latency, and TCP connection setup. Even on fiber, the cumulative delay is visible. On a page with a few plugins active, you're looking at a second or more of database latency before the first byte of HTML reaches the browser.

Moving the entire PHP stack to the home server inverts the problem. Every database query runs at local NVMe speeds — sub-millisecond. The only thing crossing the WAN link is one HTTP request and one HTTP response. The database never leaves the machine it lives on.

---

### Step 1: Tailscale — the network layer

Tailscale provides a WireGuard-based mesh network. Each device gets a static private IP in the `100.x.x.x` range and an optional MagicDNS hostname. Traffic between nodes is encrypted end-to-end. No port forwarding on the home router, no dynamic DNS, no exposing SSH to the public internet.

**Install on both machines:**

```bash
# Install Tailscale
curl -fsSL https://tailscale.com/install.sh | sh

# Authenticate and connect
sudo tailscale up
```

Once connected, note the Tailscale IP of the home server — you'll use it in the VPS proxy configuration. It stays static as long as the machine stays connected to your Tailscale network.

**Why HTTP between proxy and backend:**  Tailscale already encrypts the wire. Adding a second TLS layer inside the tunnel would add negotiation overhead with no security benefit — the traffic is already encrypted by WireGuard before it leaves either machine. The home server's nginx listens on port 80, bound to its Tailscale IP and localhost only.

<!-- pagebreak -->

### Step 2: The static asset mirror

Dynamic requests cross the WAN link — they're small, and the home server's hardware makes short work of them. But static assets — images, CSS, JavaScript, fonts — would also cross that link on every uncached request. That's wasteful. A 2 MB header image takes 160 milliseconds over a 100 Mbps uplink, and every visitor loading the page for the first time pays that cost. An rsync cron job on the VPS pulls static files from the home server every 10 minutes.

Create a dedicated SSH key on the VPS for the rsync job — no passphrase, restricted to this one task:

```bash
# On the VPS — generate a key just for rsync
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519_rsync -N "" -C "rsync-static-mirror"
```

The `-N ""` creates the key without a passphrase — cron can't prompt for one. Now get the public key onto the home server.

If the home server still accepts password authentication, copy the key with `ssh-copy-id` — then go lock down SSH using the guide linked below:

```bash
ssh-copy-id -i ~/.ssh/id_ed25519_rsync.pub username@100.100.100.100
```

If password authentication is already disabled — as it should be — append the public key manually on the home server:

```bash
# On the VPS — print the public key
cat ~/.ssh/id_ed25519_rsync.pub

# On the home server — append it to authorized_keys
echo "ssh-ed25519 AAAAC3..." >> ~/.ssh/authorized_keys
```

Limit what this key can do on the home server by adding command restrictions to its `authorized_keys` entry. The full approach — key hardening, `authorized_keys` options, and securing SSH — is covered in the [Hardening SSH](/hardening-ssh/) guide.

**The rsync script — on the VPS:**

```bash
#!/bin/bash
# /usr/local/bin/sync-remote-static.sh

TAILSCALE_IP="100.100.100.100"  # Your home server's Tailscale IP
REMOTE_USER="username"
REMOTE_PATH="/home/username/www/example.com/public_html/"
LOCAL_PATH="/home/username/www/example.com/public_html/"

rsync -avz --delete \
    -e "ssh -i /home/username/.ssh/id_ed25519_rsync" \
    --include='wp-content/***' \
    --include='wp-includes/***' \
    --exclude='*.php' \
    --exclude='wp-config.php' \
    --exclude='.htaccess' \
    --exclude='.user.ini' \
    "$REMOTE_USER@$TAILSCALE_IP:$REMOTE_PATH" \
    "$LOCAL_PATH"
```

PHP files are explicitly excluded. Even if the mirror copied everything, nginx on the VPS has no `php.conf` include for the proxied site — there is no PHP handler configured for it. A `.php` file served from the VPS disk is served as plain text, not executed.

Schedule it every 10 minutes:

```bash
# /etc/cron.d/sync-remote-static
*/10 * * * * username /usr/local/bin/sync-remote-static.sh > /dev/null 2>&1
```

For a busy editorial site where images are uploaded frequently, reduce the interval to 1–2 minutes. For a personal blog where new uploads are rare, 10 minutes is plenty. The first visitor after an upload gets the slower proxied path; the next rsync run picks up the file, and from then on it's served from the VPS disk.

**The upstream pool — on the VPS:**

Before the `server` block, define an upstream pool that points at the home server's Tailscale IP. The `keepalive` directives hold connections open between the VPS and the backend so nginx doesn't tear down and rebuild a TCP connection inside the WireGuard tunnel for every proxied request:

```nginx
upstream home_backend {
    server 100.100.100.100:80;  # Home server's Tailscale IP
    keepalive 16;               # Keep up to 16 idle connections warm
    keepalive_timeout 120s;     # Hold idle connections open longer
    keepalive_requests 1000;    # Requests per connection before recycling
}
```

Without keepalive, every proxied request — and a single WordPress page issues one PHP request for the HTML plus follow-up requests for any assets not yet synced — pays the TCP three-way handshake over WireGuard. On a 20ms link that's 20ms of unnecessary latency per connection. With keepalive, the first request establishes the connection and subsequent requests reuse it. The `keepalive_requests 1000` recycles each connection after a thousand requests to prevent the backend from holding stale connections indefinitely.

**The nginx config — on the VPS:**

Static paths are intercepted and served from local disk before the proxy directive is reached:

```nginx
upstream home_backend {
    server 100.100.100.100:80;
    keepalive 16;
    keepalive_timeout 120s;
    keepalive_requests 1000;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name example.com;

    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    root /home/username/www/example.com/public_html;

    access_log /var/log/nginx/example.access.log;
    error_log /var/log/nginx/example.error.log;

    include drop.conf;

    # --- Static assets served from local disk ---

    # Images — immutable, no WAN hop
    location ~* ^/wp-content/.*\.(png|jpg|jpeg)$ {
        try_files $uri @backend;
        expires max;
        add_header Cache-Control "public, no-transform, immutable";
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
    }

    location ~* ^/wp-content/.*\.(gif|ico|webp|woff2|woff|ttf)$ {
        try_files $uri @backend;
        expires max;
        add_header Cache-Control "public, no-transform, immutable";
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
    }

    # CSS, JS — revalidation allowed
    location ~* ^/wp-content/.*\.(css|js|html|htm|txt|xml|svg)$ {
        gzip_static on;
        try_files $uri @backend;
        expires max;
        add_header Cache-Control "public, must-revalidate, proxy-revalidate";
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
    }

    # Catch-all for wp-content and wp-includes
    location /wp-content/ { try_files $uri @backend; }
    location /wp-includes/ { try_files $uri @backend; }

    # --- Dynamic requests proxied to home server ---

    location / {
        include proxy_params;
        proxy_pass http://home_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
    }

    location @backend {
        include proxy_params;
        proxy_pass http://home_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
    }
}
```

How the `try_files` chain works: A request for `/wp-content/uploads/photo.jpg` checks the VPS disk first. If the rsync job synced it, nginx serves it directly — zero WAN hops, full cache headers. Cloudflare caches it at the edge. If the file hasn't been synced yet — uploaded within the last 10 minutes — `try_files` falls through to the named `@backend` location, which proxies to the home server.

`proxy_http_version 1.1` and `proxy_set_header Connection ""` are what make the upstream keepalive pool actually work. Nginx talks HTTP/1.0 to backends by default, and HTTP/1.0 closes the connection after every request. Switching to 1.1 and clearing the `Connection` header lets nginx manage persistent connections itself — the upstream `keepalive` directive then controls how many stay open and for how long. These directives live in the location blocks, not in `proxy_params`, because not every proxy target benefits from keepalive and you don't want to force HTTP/1.1 on a backend that expects 1.0.

The HSTS header is repeated in every location block that uses `add_header` for other purposes — nginx replaces parent headers, it doesn't merge them, so omitting HSTS in these blocks would mean static assets go out without it.

The `drop.conf` include is the same housekeeping snippet used across every site on this server — it denies access to hidden files, backup files, and sensitive extensions before they reach the proxy or a PHP handler. The full file is in the [Securing Nginx and PHP](/securing-nginx-php/) guide. The `proxy_params` include is the standard set of headers that tell the backend what the original request looked like:

```nginx
# proxy_params — included in every proxy location
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-Host $http_host;
```

These headers are what let the backend WordPress site know it's running behind a proxy — `X-Forwarded-Proto` tells it the original connection was HTTPS even though the proxy talks to it over HTTP.

---

### Step 3: The home server configuration

The backend nginx is minimal — HTTP only, no SSL, no HSTS. Tailscale encrypts the wire, so there's no security benefit to adding a second TLS layer inside the tunnel.

```nginx
server {
    listen 100.100.100.100:80;  # Tailscale IP only
    listen 127.0.0.1:80;        # localhost for internal scripts

    server_name example.com;

    root /home/username/www/example.com/public_html;

    access_log /var/log/nginx/example.access.log;
    error_log /var/log/nginx/example.error.log;

    include wp.conf;

    location / {
        try_files $uri $uri/ /index.php$is_args$args;
    }

    include drop.conf;
	include static.conf;
	include php.conf;
}
```

A note on `client_max_body_size` (inside wp.conf): whatever you set on the home server must match or be less than what the VPS proxy allows. Nginx's default is 1 MB. If the proxy keeps that default and the home server is configured for 16 MB, any upload between 1 and 16 MB gets rejected by the proxy before the home server ever sees it — the client receives a 413 Request Entity Too Large and the upload silently fails. Set the directive in both places or, if you prefer to keep the proxy configuration leaner, set it on the proxy and let the home server match it. The [WordPress on Nginx guide](/installing-wordpress-on-nginx/) covers `client_max_body_size` tuning alongside PHP upload limits.

The backend uses the same modular snippet structure as any standalone site — `drop.conf` for hidden files and backup patterns, `wp.conf` for WordPress-specific blocks, `static.conf` for asset headers (without HSTS — the proxy owns that header), and `php.conf` for the PHP handler. The only difference: the server listens exclusively on the Tailscale IP and localhost. It is not reachable from the public internet. The full WordPress security configuration is covered in the [WordPress on Nginx guide](/installing-wordpress-on-nginx/).

**WordPress HTTPS awareness:**  Since the backend receives HTTP requests from the proxy, WordPress needs to know the original connection was HTTPS. Add this to `wp-config.php`:

```php
// Force HTTPS awareness behind a proxy
if (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https') {
    $_SERVER['HTTPS'] = 'on';
}

// Hardcode the public URL
define('WP_HOME', 'https://example.com');
define('WP_SITEURL', 'https://example.com');

// Disable built-in cron — use system crontab instead
define('DISABLE_WP_CRON', true);
```

Without the `$_SERVER['HTTPS']` override, WordPress generates `http://` URLs for every asset, every link, and every redirect — the admin panel breaks, mixed content warnings appear, and the site becomes unusable. The system cron replacement is covered in the [WP-CLI guide](/wp-cli-wordpress-vps-management/).

---

### Step 4: Cloudflare — transparent edge

Cloudflare sits in front of the VPS but makes zero security decisions. The same transparent proxy configuration applies here as on any origin — the VPS owns every header, every redirect, every policy:

:::cardgrid
:::card
**SSL/TLS: Full (Strict)**

Validates the VPS origin certificate. The home server never sees Cloudflare traffic — it only sees the VPS, which it trusts.
:::
:::card
**HSTS, Auto Minify, Rocket Loader, Polish: Off**

The VPS owns every header and optimization decision. The full rationale for every toggle is in the [Cloudflare Edge Configuration](/cloudflare-edge-configuration/) guide.
:::
:::

Cloudflare does what it's best at — DDoS protection, edge caching, anycast DNS — and the VPS handles everything else.

<!-- pagebreak -->

### Caveats

**Home internet is the bottleneck.**  Your uplink speed and latency to the VPS determine how fast dynamic requests complete. On fiber with 100 Mbps upload and sub-20ms latency to the VPS, PHP responses arrive in under 50ms including WireGuard overhead — faster than most shared hosting. On cable with 10 Mbps upload, every uncached dynamic request pays 80–100ms just to transfer the response body. The static mirror absorbs the bulk of the page weight — CSS, JS, images, fonts all come from the VPS disk — but time-to-first-byte for PHP is gated by your home uplink.

Rule of thumb: if your home upload is 20 Mbps or higher and latency to the VPS is under 40ms, this architecture is viable for production. Below that, it's fine for development and staging but not for public traffic. Test your actual latency with a ping from the VPS to the home server's Tailscale IP — WireGuard adds about 1–2ms overhead on modern hardware.

**The rsync lag.**  Media uploaded through the WordPress admin isn't served from the VPS disk until the next cron run. The first visitor after an upload gets the slower proxied path. For a site where images are uploaded once a week, this is invisible. For a news site with hourly photo galleries, reduce the cron interval or trigger the sync from a WordPress hook on `wp_handle_upload` — but that adds complexity. Start with the cron approach and tighten it only if you actually feel the lag.

**Bot noise on the VPS.**  A small VPS acting as a proxy still receives every bot, scanner, and credential-stuffer that probes its public IP. Each blocked request — the 403 for `/.env`, the 444 for a bogus hostname — consumes a small amount of nginx worker time. On a 1 GB Nanode where every megabyte of RAM and every CPU cycle counts, silencing that noise at the firewall level keeps resources free for actual proxying. The [fail2ban + nftables guide](/fail2ban-nftables-blacklists/) covers the full setup — SSH and Nginx jails, crowd-sourced blacklists, and a daily cron job that drops known bad actors before they reach nginx. On a lean proxy, that's the difference between a machine that spends its day responding to bots and one that spends it serving your traffic.

**Dual server maintenance.**  You now maintain two nginx configurations and two sets of snippets. The modular approach — `drop.conf`, `static.conf`, reusable includes — keeps the divergence manageable, but it's still two machines to patch, monitor, and troubleshoot. If the VPS is a dedicated proxy with no PHP or MariaDB installed, the split is cleaner: the VPS runs nginx and rsync, the home server runs the full stack. If you host production sites on the VPS alongside the proxy — as I do — you're maintaining two PHP installs, two MariaDB instances, and two sets of monitoring rules. Either way, when you change a security rule on one machine, check whether it applies to the other.

**Home ISP, power, and hardware are single points of failure.**  Your VPS has redundant power, multiple network uplinks, and a provider SLA. Your basement has one circuit breaker, one ISP, and one power supply. If uptime matters — a business site, a client project — host everything on the VPS or a second cloud instance. If a few hours of downtime during a power outage is acceptable — a personal blog, a side project — the architecture works. Cloudflare's Always On feature won't save you here: it only kicks in when the origin is completely unreachable, and a VPS that's humming along but unable to reach the backend still looks healthy from the outside. If you're crafty enough to write a monitoring script on the VPS that detects the backend is down and swaps in a static maintenance page at the proxy level, you've earned the uptime you get. The rest of us just accept that the basement is not a data center.

---

### When this makes sense

:::cardgrid
:::card
**You have a powerful home server and a cheap VPS**

Maximize hardware ROI. The home machine does the heavy lifting. The VPS does what it's good at — SSL, caching, DDoS absorption.
:::
:::card
**You want to keep your database at home**

Privacy or data sovereignty concerns. The database never leaves your network. The VPS never sees a query.
:::
:::card
**Your home internet is fast and stable**

Fiber with low jitter. The WAN hop is invisible to visitors. Static mirroring handles the heavy assets.
:::
:::card
**You want full control without managed hosting pricing**

Dedicated hardware, your kernel, your config, zero per-site markup. The VPS is $5/month. The home server is hardware you already own.
:::
:::

If your home internet is slow, metered, or unreliable, or if you need five-nines uptime, this architecture isn't the right fit — host everything on the VPS or add a second cloud instance. For everyone else: the home hardware does the work, the VPS does the networking, and Cloudflare does the edge. Every layer does its job and stays out of the way.
