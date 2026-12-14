---
title: "Access Jellyfin Remotely Using an Nginx Reverse Proxy"
date: "2026-05-11 00:05:44"
summary: "Use Nginx as a reverse proxy to securely access your Jellyfin media server from anywhere — with SSL, security headers, WebSocket support, and dynamic DNS for residential connections."
category: "nginx"
tags: [nginx,ssl,proxy]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. Each configuration is audited for production stability and modern security standards."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    compatibility: "Tested against current stable releases. The reverse proxy configuration works on any Nginx 1.18+ build with the standard `ngx_http_proxy_module`."
    updates:
    - date: "2026-11-25"
      text: "Removed the deprecated `http2` listen parameter (HTTP/2 is negotiated via ALPN on modern builds). Removed the obsolete `interest-cohort=()` directive from the Permissions-Policy header. Moved the ACME location to the `^~` form used by `listen.conf` and cross-linked the securing guide. Updated the catch-all section to note that a 443 catch-all needs a certificate before it can return 444, and pointed to the `honeypot.conf` pattern for the full version. Added cross-link to the WordPress home-server proxy guide for the Tailscale alternative to port forwarding."
    - date: "2026-05-21"
      text: "Production audit — bumped Nginx to 1.30.1. Removed PHP-FPM version from audit (this is a reverse proxy, not a PHP application). Added cross-links to the Cloudflare Real IP guide (for DDNS and proxy-aware Nginx config), the rate-limiting guide, and the fail2ban + nftables guide." 
---

Nginx is an excellent reverse proxy — it can sit in front of your web applications and forward traffic to backend services, adding SSL, caching, rate limiting, and security headers along the way. One of my favorite uses is exposing a [Jellyfin](https://jellyfin.org/) media server running at home through a public-facing Nginx server, so I can stream my media library from anywhere.

**What You'll Need**

* A VPS or dedicated server running Nginx that's publicly reachable (Linode, DigitalOcean, etc.)
* Jellyfin installed and running on a machine on your home network (default port **8096**)
* A domain name pointed to your VPS
* **Port 8096 forwarded**  on your home router to the machine running Jellyfin — without this, Nginx can't reach it and you'll get 502 errors

**The Basic Idea**

A visitor requests `jelly.yourdomain.com`. Nginx on your VPS receives the request, connects back to your Jellyfin server at home over the public internet, fetches the response, and passes it back to the visitor. The visitor never knows your home IP address — they only talk to the VPS. Meanwhile, Nginx layers on SSL, security headers, and access controls that Jellyfin might not handle gracefully on its own.

---

### The Configuration

```nginx
server {
    listen 443 ssl;
    server_name jelly.yourdomain.com;

    # SSL certificates — use Let's Encrypt for free automated certs
    ssl_certificate /etc/letsencrypt/live/jelly/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/jelly/privkey.pem;

    # Turn off access logging to keep disks clean (error log stays on)
    access_log off;
    error_log /var/log/nginx/jelly.error.log;

    # Increase upload size for posters, album art, etc.
    client_max_body_size 20M;

    # Store the address of your home Jellyfin server
    # This is your ISP-assigned public IP — the one you see
    # at whatismyip.com from your home network.
    # Port 8096 must be forwarded on your home router to the
    # machine running Jellyfin, or Nginx will get 502 errors.
    # If your IP changes, see the Dynamic IPs section below.
    set $jellyfin 203.0.113.50;

    # ---- Security Headers ----

    # Restrict what browser features the page can use
    add_header Permissions-Policy "accelerometer=(), ambient-light-sensor=(), "
        "battery=(), bluetooth=(), camera=(), clipboard-read=(), "
        "display-capture=(), document-domain=(), encrypted-media=(), "
        "gamepad=(), geolocation=(), gyroscope=(), hid=(), "
        "idle-detection=(), keyboard-map=(), "
        "local-fonts=(), magnetometer=(), microphone=(), payment=(), "
        "publickey-credentials-get=(), serial=(), sync-xhr=(), "
        "usb=(), xr-spatial-tracking=()" always;

    # Content Security Policy — restricts what can load and from where
    # External JS like Chromecast's cast_sender.js must be whitelisted
    add_header Content-Security-Policy "default-src https: data: blob: ; "
        "img-src 'self' https://* ; "
        "style-src 'self' 'unsafe-inline'; "
        "script-src 'self' 'unsafe-inline' "
        "https://www.gstatic.com https://www.youtube.com blob:; "
        "worker-src 'self' blob:; "
        "connect-src 'self'; "
        "object-src 'none'; "
        "frame-ancestors 'self'; "
        "font-src 'self'";

    # ---- Main Proxy ----
    location / {
        proxy_pass http://$jellyfin:8096;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $http_host;

        # Disable buffering — streaming can get very resource-heavy otherwise
        proxy_buffering off;
    }

    # ---- WebSocket Proxy (needed by Jellyfin clients) ----
    location /socket {
        proxy_pass http://$jellyfin:8096;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $http_host;
    }
}
```

Note the ACME renewal path isn't in this block — in production it lives in `listen.conf`, the consolidated SSL/HSTS/ACME include that always runs first. The [Securing Nginx and PHP](/securing-nginx-php/) guide covers the full setup. If you're running standalone, the snippet at the end of this article shows the `^~` form you need.

### Breaking Down the Key Directives

`proxy_pass http://$jellyfin:8096;` — This is where the magic happens. Nginx connects back to your home network over the public internet and fetches whatever Jellyfin serves up. The address in `$jellyfin` should be your **home's public IP** (find it at whatismyip.com from home). Using a variable rather than hardcoding the IP directly in `proxy_pass` also makes DNS-based approaches possible (see the dynamic IP note below).

`proxy_set_header` — These tell Jellyfin what the original request looked like. `X-Forwarded-For` passes along the visitor's real IP so your Jellyfin logs show actual users, not just your VPS. `X-Forwarded-Proto` tells Jellyfin the original connection was HTTPS even though Nginx talks to it over plain HTTP internally. `X-Forwarded-Host` preserves the original hostname.

`proxy_buffering off;` — Critical for media streaming. When buffering is enabled, Nginx waits to receive the entire backend response before sending it to the client. With video, that means huge memory consumption and stuttering playback. Turn it off.

`client_max_body_size 20M;` — This is one of the few places a server-level body size is the right call. Jellyfin has no separate admin-location boundary the way a CMS does; uploads arrive through the same proxy path as everything else. Scoping it to a location would just mean duplicating the directive across every upload endpoint.

### The WebSocket Bit

Jellyfin uses WebSockets for real-time communication with clients — play/pause events, progress updates, and so on. The `/socket` location block upgrades the HTTP connection to a WebSocket connection when requested. Without this, some Jellyfin clients will behave strangely or fail to connect entirely.

### A Note on Dynamic IPs

Most residential ISPs give you a dynamic IP that changes from time to time. Hardcoding an IP in the config will eventually break. You have a few options:

* **Dynamic DNS (DDNS)** — Run a DDNS client at home (many routers have one built in) so a hostname like `home.yourdomain.com` always points to your current public IP. Then swap `set $jellyfin 203.0.113.50;` for `set $jellyfin home.yourdomain.com;` — and add a `resolver` directive so Nginx re-resolves DNS periodically instead of once at startup. For example: `resolver 1.1.1.1 valid=300s;` and `set $jellyfin home.yourdomain.com;`
* **IPv6** — If your ISP provides native IPv6, your home machines likely have static or semi-static public IPv6 addresses. You can skip port forwarding and dynamic DNS entirely by using the Jellyfin machine's IPv6 address directly (though you'll still want firewall rules to restrict access).
* **WireGuard tunnel** — Instead of exposing port 8096 to the internet at all, connect your home machine and VPS over a WireGuard VPN. Nginx proxies to the home machine's WireGuard IP (e.g. `10.0.0.2`). More secure since no ports need to be open at home beyond WireGuard itself, but a bit more setup. This is the architecture I now use for my own home-server proxying — the full writeup, including the static-asset mirror and the keepalive pool, is in the [Reverse Proxying WordPress from a Home Server](/reverse-proxy-wordpress-home-server/) guide. The principles carry over to Jellyfin directly.

For most people, DDNS is the simplest approach. Many routers and NAS devices support it out of the box with providers like DuckDNS, Cloudflare, or afraid.org. If you're already using Cloudflare for your domain's DNS, the [Cloudflare Real IP with Nginx](/cloudflare-real-ip-nginx/) guide covers the Nginx-side configuration for proxy-aware logging and rate limiting — useful context if you're running both a reverse proxy and web-facing sites on the same server.

### Security: Never Use $host in proxy_pass

A dangerous shortcut you might see in some tutorials looks like this:

```nginx
server {
    listen 80;
    location / {
        # DANGER — do not do this
        proxy_pass http://$host;
    }
}
```

This takes whatever hostname the visitor requested and forwards traffic to it. Sounds convenient — until someone points a random domain at your server and turns it into an open proxy for abuse, bandwidth theft, or worse. Always hardcode the destination or use a controlled variable like we've done above.

### Blocking Unmatched Requests

To prevent your Nginx server from responding to requests for hostnames you haven't configured, add a catch-all block that silently drops them:

```nginx
server {
    listen 80 default_server;
    server_name _;
    return 444;
}

server {
    listen 443 ssl default_server;
    server_name _;

    # A 443 catch-all still needs a certificate to complete the TLS
    # handshake before it can return 444 — reuse any valid cert for this.
    ssl_certificate /etc/letsencrypt/live/mysite.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mysite.com/privkey.pem;

    return 444;
}
```

`444` closes the connection immediately with no response. The TLS handshake needs a certificate before nginx can even get to that step on port 443, so the catch-all reuses an existing cert — it doesn't matter which one, because the connection never serves content. The full production version of this — with the same deny patterns as the main server blocks, logged separately for fail2ban — is the `honeypot.conf` pattern in the [Securing Nginx and PHP](/securing-nginx-php/) guide.

### SSL with Let's Encrypt

The configuration above assumes you've already obtained certificates. If you haven't, [Certbot](https://certbot.eff.org/) makes it easy. The ACME challenge path needs to be reachable for automated renewals. In production it lives in `listen.conf`; if you're running standalone, use the `^~` form so a regex location can't swallow it first:

```nginx
location ^~ /.well-known/acme-challenge/ {
    root /usr/share/nginx/html;
    allow all;
}
```

The `^~` matters because the catch-all and deny patterns use regex locations, and a plain prefix match would lose to them. If you'd rather not open port 80 at all, you can use [DNS-based validation](https://eff-certbot.readthedocs.io/en/stable/using.html#dns-plugins) instead, which proves domain ownership through a TXT record and requires no open inbound ports.

### Don't Forget Your Router

All of this assumes your home router has port **8096**  forwarded to the machine running Jellyfin. Nginx on your VPS can only proxy to what it can reach — if that port isn't open, you'll see `502 Bad Gateway` errors in your browser. For extra security, consider locking down that port forward to only accept connections from your VPS IP address in your router's firewall rules, so only your Nginx server can talk to Jellyfin and not the entire internet. The Tailscale alternative in the Dynamic IPs section removes this exposure entirely.

### Going Further

Once you have the basic proxy working, you can layer on additional protections:

* **Rate limiting**  with `limit_req` on the VPS to slow down brute-force login attempts before they even reach your home connection — see the [Rate Limiting with Nginx's limit_req](/nginx-protection/) guide for the full setup
* **Fail2ban on the home machine** — since Jellyfin logs live there, Fail2ban can read them directly and block offending IPs at the home firewall level. The [fail2ban with nftables](/fail2ban-nftables-blacklists/) guide covers the server-side setup
* **IP allowlists**  if you only want specific people accessing your server
* **Caching static assets** (CSS, JS, poster images) on the VPS to reduce load on your home connection and speed up the web interface

But the config above gives you the foundation — a secure, SSL-terminated reverse proxy for your home media server.
