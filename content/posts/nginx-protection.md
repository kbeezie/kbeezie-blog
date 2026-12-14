---
title: "Rate Limiting with Nginx's limit_req"
date: "2026-03-09 13:31:03"
summary: "Use Nginx's limit_req module to protect your site from HTTP floods and brute-force attacks — with real-world examples for static pages, PHP handlers, and login endpoints."
category: "security"
tags: [nginx,hardening,performance]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. The rate-limiting patterns described here have been verified against live traffic across multiple WordPress sites."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "The `limit_req` module is included in all standard Nginx builds. All patterns work on Nginx 1.18+."
    updates:
    - date: "2026-11-25"
      text: "Adopted 429 as the standard rate-limit status across all examples, replacing the previous 503-based guidance. Added `limit_conn_status 429` so connection-limit rejections feed the same fail2ban jail as rate-limit rejections. Updated PHP handler example to match production (`phpzone`, `burst=10`, `limit_conn phplimit 5`). Added the Cloudflare real-IP caveat for `$binary_remote_addr` keying. Clarified the 403-forbidden / 429-abuse fail2ban convention."
    - date: "2026-05-21"
      text: "Production audit — synced stack versions (Nginx 1.30.1, PHP-FPM 8.5.6). Replaced parameter reference table with card layout for mobile readability. Added cross-links to fail2ban guide, search-overload article, WordPress on Nginx guide, and securing-nginx-php guide to show where rate limiting fits in a layered defense."
---

Nginx's `limit_req` module throttles incoming requests at the server level — before they ever touch PHP, a database, or your application. It's your first line of defense against HTTP floods, brute-force login attempts, and runaway bots that might otherwise exhaust your PHP-FPM pool and serve 502 errors to everyone else.

---

### How it works

You define a shared memory zone with a rate limit, then apply it to specific locations. Nginx tracks requests per key (usually the visitor's IP) and drops or delays anything that exceeds the limit:

```nginx
# In the http { } block — define a zone
limit_req_zone $binary_remote_addr zone=flood:10m rate=5r/s;
```

:::cardgrid
:::card
`$binary_remote_addr`

Track by IP in binary format — much smaller in memory than `$remote_addr`
:::
:::card
`zone=flood:10m`

Create a shared memory zone named "flood" with 10 MB of space
:::
:::card
`rate=5r/s`

Allow 5 requests per second per tracked key
:::
:::

Now apply it to a location:

```nginx
location = /about.html {
    limit_req zone=flood nodelay;
    limit_req_status 429;
}
```

`nodelay` tells Nginx to immediately reject excess requests rather than queuing them. The default rejection status is 503, but rate limiting deserves its own signal — `limit_req_status 429` returns Too Many Requests, which is the semantically correct response and the one fail2ban watches for later in this guide. Without `nodelay`, Nginx holds excess requests in a queue and processes them as the rate allows — sometimes desirable for API endpoints, usually not for page protection.

---

### Applying it to all PHP requests

One of the most effective places for rate limiting is across all PHP handlers. A single aggressive bot hitting uncached PHP pages can exhaust your PHP-FPM pool and serve 502 errors to everyone:

```nginx
location ~ \.php$ {
    limit_req zone=phpzone burst=10 nodelay;
    limit_req_status 429;
    limit_conn phplimit 5;
    limit_conn_status 429;
    try_files $uri =404;
    include fastcgi_params;
    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}
```

`burst=10` allows a brief spike of up to 10 requests above the rate limit before rejections start. A legitimate user loading a page with several uncached assets will fire requests in quick succession — the burst accommodates that without opening the floodgates. The `limit_conn` line caps concurrent PHP requests per IP at 5, and its status is set to 429 so connection-limit rejections feed the same fail2ban jail as rate-limit rejections. The zone is defined in `http { }` as `limit_req_zone $binary_remote_addr zone=phpzone:1m rate=5r/s;`.

These examples key on `$binary_remote_addr`, which is the address Nginx sees on the socket. Behind Cloudflare or another reverse proxy, that's the proxy's IP, not the visitor's — every rate limit would apply to Cloudflare's egress addresses as a group, and real visitors would share one bucket. Restore the visitor IP first; the [Cloudflare Real IP guide](/cloudflare-real-ip-nginx/) covers the setup and the `$binary_remote_addr` versus `$realip_remote_addr` distinction.

---

### Rate limiting specific endpoints

Login forms, search boxes, API endpoints, and contact forms do more work per request than serving a cached page. Give them their own tighter limits:

```nginx
# In http { } — a separate, stricter zone
limit_req_zone $binary_remote_addr zone=login:10m rate=1r/m;

# In the server block
location = /wp-login.php {
    limit_req zone=login burst=2 nodelay;
    limit_req_status 429;
    try_files $uri =404;
    include fastcgi_params;
    fastcgi_pass unix:/var/run/php/php8.5-fpm.sock;
}
```

One request per minute for a login page. An attacker with a password list gets two quick tries (the burst) and then a wall of 429s. Combine this with fail2ban watching for repeated 429s and you've got a layered defense — the [fail2ban + nftables guide](/fail2ban-nftables-blacklists/) covers the full integration. The convention is consistent across this site's snippets: 403 for forbidden paths, 429 for rate or connection abuse, and never 503 for anything fail2ban is supposed to act on.

---

### Status codes and custom responses

The default rejection status for `limit_req` is 503, but 429 is the correct signal for rate limiting. Set it directly rather than mapping afterward:

```nginx
limit_req_status 429;
```

If you also cap concurrent connections, `limit_conn` has its own status directive — set it to match so both limits produce the same signal:

```nginx
limit_conn_status 429;
```

To serve a custom page instead of Nginx's plain 429 body, attach an `error_page` for the 429 status. The status code stays 429 and Nginx serves your page as the body:

```nginx
error_page 429 /rate_limited.html;
location = /rate_limited.html {
    root /var/www/mysite.com/errors;
    internal;
}
```

---

### A note on testing

Tools like `ab` (ApacheBench), `siege`, or `wrk` can verify your rate limiting is working:

```bash
# 100 concurrent requests, 10 at a time
ab -n 100 -c 10 https://mysite.com/about.html
```

Check your access log afterward — you should see a mix of 200s and 429s.

---

### What rate limiting won't do

`limit_req` protects against HTTP-level floods. It won't stop SYN floods, UDP amplification attacks, or volumetric DDoS that saturates your pipe before packets reach Nginx. For those, you need upstream protection — a CDN (Cloudflare, Fastly), a hardware firewall from your host, or kernel-level tools like nftables. Rate limiting in Nginx is one layer. It's a good one, but it's not the only one.

---

### Where this fits

Rate limiting works best as part of a larger strategy:

* The [fail2ban + nftables guide](/fail2ban-nftables-blacklists/) covers reactive banning and crowd-sourced blacklists — rate limiting handles the flood, fail2ban bans the repeat offenders.
* [Preventing WordPress Search Overload](/prevent-search-overload/) covers the search-specific `try_files` vs `rewrite` phase issue that trips up rate limiting on WordPress search endpoints.
* The [WordPress on Nginx guide](/installing-wordpress-on-nginx/) covers login-page rate limiting, concurrent PHP connection caps, and the full production Nginx configuration.
* [Securing Nginx and PHP](/securing-nginx-php/) covers the `botstop` pattern — adding `limit_req` to your deny blocks to throttle scanners between the first blocked request and fail2ban jail thresholds.

Full documentation: [ngx_http_limit_req_module](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html).
