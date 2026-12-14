---
title: "Security Series"
date: "2026-05-13 20:37:55"
summary: "A curated guide through every security article on here — from understanding what's attacking your server to catching compromised plugins before they exfiltrate data."
category: ""
tags: []
position: 10
---

A curated guide through every security article on this site — arranged in the order you should tackle them, not by publication date.

---

### 1. Understand What You're Up Against

**[Common Web Attack Bots and Scanners](/common-web-attack-bots-scanners)** Config-file harvesters, vulnerability scanners, credential-stuffing bots, and directory brute-forcers — what they look for, why they hurt performance even when they fail, and how to spot them in your logs.

---

### 2. Lock the Doors

**[Hardening SSH on Linux](/hardening-ssh)** Ed25519 keys, sshd_config hardening, fail2ban, port changing, and key management — secure the primary door into your server before worrying about anything else.

**[SSH Access Through Tailscale Behind a Cloud Firewall](/tailscale-ssh-cloud-firewall)** Lock SSH down to a WireGuard mesh — accessible from anywhere without exposing a public port, with direct IP fallbacks for when the mesh is down. Three paths in, enforced at the cloud firewall level.

**[Securing Nginx and PHP](/securing-nginx-php)** User separation, PHP-FPM hardening, connection limits, rate limiting, and PHP configuration defaults that won't leave you exposed.

**[PHP Defense in Depth After PHP2Shell](/php-defense-in-depth-after-php2shell)** What an engine-level PHP bug teaches about hardening: why `disable_functions` and `open_basedir` can't stop memory corruption, and the per-site FPM pools, input-shape limits, and patch-and-buy-time layers that actually contain the blast radius.

**[Restoring Real Visitor IPs with Cloudflare](/cloudflare-real-ip-nginx)** Configure Nginx to restore real visitor IPs behind Cloudflare — correct access logs, rate limiting, and IP-based access control.

**[Cloudflare as a Transparent Proxy: Zero-Interference Edge Configuration](/cloudflare-edge-configuration)** Turn off every Cloudflare feature that modifies content or injects headers, and configure the origin to own every security decision. Includes custom WAF rules, origin hardening checklist, and troubleshooting.

**[Blocking Direct-to-Origin Access with a Cloud Firewall](/blocking-direct-to-origin-access-with-a-cloud-firewall)** Stop port scanners and direct-to-IP attacks before they reach your server. A stateless cloud firewall — free on most providers — drops all traffic on ports 80 and 443 that doesn't originate from Cloudflare's IP ranges.

---

### 3. Monitor and Respond

**[Fail2ban with nftables and Crowd-Sourced Blacklists](/fail2ban-nftables-blacklists)** SSH and Nginx forbidden-request jails, AbuseIPDB reporting, incremental banning, and daily blacklist imports from AbuseIPDB, Bitwire, and Spamhaus. Includes the 404 crawl-bot rate-limiting addendum.

**[Detecting Compromised PHP Sites with a Squid Proxy](/detecting-compromised-php-squid-proxy)** Force all PHP outbound traffic through a monitored proxy and trace every external connection back to the exact script and site that made it — catch C2 callbacks and data exfiltration that inbound firewalls miss.

---

### 4. Layer Additional Protections

**[Rate Limiting with Nginx's limit_req](/nginx-protection)** Throttle incoming requests at the server level — static pages, PHP handlers, and login endpoints — before they exhaust your application.

**[Preventing WordPress Search Overload](/prevent-search-overload)** WordPress search queries hit the database with no caching layer. Three lines of Nginx config caps them before they become a problem.

**[Protecting Folders with Nginx Basic Auth](/protecting-folders-with-nginx)** Gate staging sites, admin panels, and internal tools behind a password with SHA-512 hashes, IP allowlists, and fail2ban integration.

**[Let's Encrypt Without Certbot Touching Your Nginx Config](/letsencrypt-certbot-without-nginx-plugin)** Issue and renew certificates with certonly — full control of your configuration, no auto-generated edits.

**[Automated Off-Site Backups with rclone](/automated-off-site-backups-rclone)** Backups are the last line of defense. One dump file per database, one target automatic, one independent — rclone to Proton Drive, a home server over Tailscale, or any provider that speaks SFTP, with age-based pruning and cron scheduling.