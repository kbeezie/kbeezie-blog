---
title: "Fail2ban with nftables and Crowd-Sourced Blacklists"
date: "2026-05-13 18:00:32"
summary: "Set up fail2ban for SSH and Nginx with AbuseIPDB reporting, incremental bans, and daily blacklist imports from AbuseIPDB, Bitwire, and Spamhaus — a layered defense that catches bots before they reach your application."
category: "security"
tags: [fail2ban,hardening,nginx,performance,cli]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. Each configuration is audited for production stability and modern security standards."
    lastAudit: "May 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "Tested against current stable releases. While optimized for the stack above, core logic remains relevant for Nginx 1.26+ and PHP 8.2+ environments."
    updates:
    - date: "2026-06-03"
      text: "Added CINS Army (cinsscore.com) as a fourth daily blacklist source — a free, algorithmically scored bad-IP list that requires no API key. Complements AbuseIPDB's consensus model by catching threats that haven't yet reached the 90% confidence threshold. Updated the combine-and-deduplicate step to include the new source in the IPv4 pipeline."
    - date: "2026-05-15"
      text: "Full-stack production audit — fixed `$realip_remote_addr` vs `$binary_remote_addr` rate-limit keying, corrected SSH `journalmatch` to include `sshd-session`, added `bantime.maxtime` caps, added `nginx-404` jail for 404-storm scanners, added `.well-known` exceptions for traffic-advice/tdmrep.json, centralized `ignoreip` in `[DEFAULT]`. MariaDB buffer pool halved, PHP-FPM memory limit and child count tuned for 2 GB VPS."
    - date: "2026-05-13"
      text: "Added Step 5b and nginx-ratelimit jail — rate‑limiting the PHP handler with `limit_req` and a `nginx-ratelimit` fail2ban jail to catch 404 crawl bots that bypass the forbidden filter. Triggered by a real `curl/8.7.1` scanner probing 40+ encoded framework paths through WordPress."
    - date: "2026-05-12"
      text: "Updated Step 5a failregex after a real-world URL‑encoded `.env` scanner bypassed the default `__prefix_line` filter. Replaced with explicit timestamp‑aware patterns; documented why the shipped default fails on most Nginx error‑log formats."
---

Fail2ban watches your logs for suspicious patterns and temporarily bans offending IPs at the firewall level. Combined with crowd-sourced blacklists from AbuseIPDB, Bitwire, Spamhaus, and CINS Army, you get a layered defense that catches both repeat offenders hitting your server right now and known bad actors flagged across the internet. This guide covers the full setup — SSH hardening, Nginx forbidden-request jails, AbuseIPDB reporting, incremental banning, and daily blacklist population with nftables.

**How the pieces fit together**

There are two independent systems working in parallel, both feeding into nftables:

* **fail2ban (reactive)** — watches your Nginx error log and SSH auth log in real time. When an IP triggers a jail rule enough times, fail2ban adds it to an nftables set and optionally reports it to AbuseIPDB. Bans expire on a timer.
* **Daily blacklist cron (proactive)** — fetches known-bad IP ranges from AbuseIPDB, Bitwire, and Spamhaus every night, then loads them into separate nftables sets. These IPs are dropped before they ever reach Nginx or SSH. The sets are flushed and repopulated each run, so entries follow each source's refresh cycle.

Both systems insert drop rules into the same `inet f2b-table`. fail2ban handles the targeted attackers probing your site right now; the blacklist handles the global background radiation. Together they cover both the directed attacks and the drive-by noise.

---

**Prerequisites**

* A Linux server with nftables (the default firewall backend on modern Debian/Ubuntu/RHEL)
* Nginx with `deny all` rules already in place (the jail triggers on 403 responses)
* An <a href="https://www.abuseipdb.com/register" target="_blank" rel="noopener">AbuseIPDB API key</a> (free tier allows 1,000 reports per day, 3,000 for verified domains)

If you'd rather not sign up for anything, Spamhaus, Bitwire, and CINS Army all require no API key or registration. Together they still produce a substantial blocklist — remove AbuseIPDB from the fetch section and the combine step, and the script runs without it. The reporting function (fail2ban reporting abusive IPs back to AbuseIPDB) won't work without an API key, but the inbound blacklist operates independently.

---

### Step 1: Install fail2ban and nftables

```bash
# Debian/Ubuntu
sudo apt install fail2ban nftables

# RHEL/Fedora/Rocky
sudo dnf install fail2ban nftables

# Enable nftables and fail2ban at boot
sudo systemctl enable nftables fail2ban
```

Verify nftables is the active backend — modern systems use it by default, but it's worth confirming:

```bash
sudo nft list ruleset
```

If you see an empty ruleset (just a table definition or nothing at all), nftables is running and ready.

---

### Step 2: Set up nftables for the blacklist sets

The crowd-sourced blacklist script (Step 7) populates two nftables sets — `abuse-blacklist` (IPv4) and `abuse-blacklist6` (IPv6). Create the table and sets now so they exist before anything references them. Add this to `/etc/nftables.conf` or apply it directly:

```bash
sudo nft add table inet f2b-table
sudo nft add set inet f2b-table abuse-blacklist  { type ipv4_addr; flags interval; }
sudo nft add set inet f2b-table abuse-blacklist6 { type ipv6_addr; flags interval; }

# Drop traffic from blacklisted IPs — must come before your accept rules
sudo nft insert rule inet f2b-table input ip saddr @abuse-blacklist drop
sudo nft insert rule inet f2b-table input ip6 saddr @abuse-blacklist6 drop
```

If you don't already have an `inet f2b-table` (fail2ban creates one automatically on first ban), create it manually first. The `flags interval;` is critical — it allows the set to store CIDR ranges, not just individual IPs.

---

### Step 3: Design your Nginx blocks to work with fail2ban

The nginx-forbidden jail triggers on 403 responses. This means your Nginx `deny all;` rules are now part of your intrusion detection system — every 403 is a signal. But for URLs where you don't want to risk accidental bans (legitimate users hitting a valid but temporarily unavailable endpoint), use `return 444` instead:

```nginx
# Deny — produces a 403, triggers fail2ban
location ~* ^/(wp-config\.php|readme\.html|license\.txt) {
    deny all;
}

# Silent drop — produces no response, does NOT trigger fail2ban
location = /some-endpoint {
    return 444;
}
```

A 444 closes the connection immediately with no HTTP response. It's not logged as a 403, so fail2ban ignores it. This gives you a two-tier system:

* **403:** "You're looking for something you shouldn't be — and I'm telling the whole neighborhood about it" (logged, reported to AbuseIPDB, and banned on repeat)
* **444:** "I don't want to talk to you, but I'm not making a federal case out of it" (silent, no ban risk, used for rate-limited or temporarily disabled endpoints)

**.well-known paths that should never 403:**  Google Chrome sends automated probes to `/.well-known/traffic-advice` for performance optimization hints. AI crawlers check `/.well-known/tdmrep.json` for EU AI Act training-data opt-out. Both expect a silent acknowledgment, not a 403. Add these exact-match locations before your dot-file catch-all:

```nginx
location = /.well-known/traffic-advice { return 204; }
location = /.well-known/tdmrep.json    { return 204; }
```

`204 No Content` tells the client "acknowledged, nothing to return." It generates no error log entry, costs zero bytes of body, and won't trigger your `nginx-forbidden` jail. Without these, each probe produces a 403 that fills your error log with noise and risks banning Googlebot.

---

### Step 4: Create the AbuseIPDB action
Fail2ban ships with a default AbuseIPDB action, but you may want a custom one with finer control over categories. Create `/etc/fail2ban/action.d/abuseipdb.local`:

```bash
[Definition]
actionban = curl -s -o /dev/null --fail --tlsv1.2 \
    -H "Key: <abuseipdb_apikey>" \
    -H "Accept: application/json" \
    -d "ip=<ip>" \
    -d "categories=<abuseipdb_category>" \
    -d "comment=<abuseipdb_comment>" \
    "https://api.abuseipdb.com/api/v2/report"

[Init]
abuseipdb_apikey = YOUR_API_KEY_HERE
abuseipdb_category = 18,22
abuseipdb_comment = Fail2Ban banned this IP after repeated failed attempts
```

Adjust `abuseipdb_category` to match what you're blocking:

- **18** — Brute-force (SSH, login pages)
- **19** — HTTP POST/scanning attacks
- **21** — Web application attacks
- **22** — SSH abuse

Replace `YOUR_API_KEY_HERE` with your actual AbuseIPDB key. Restrict permissions on the file — it contains a secret:

```bash
sudo chmod 600 /etc/fail2ban/action.d/abuseipdb.local
```

---

### Step 5: Create the fail2ban filters

You need three filters. Create each file as shown below.

### 5a. nginx-forbidden — catches 403 responses from your deny rules

Create `/etc/fail2ban/filter.d/nginx-forbidden.conf`:

```bash
[Definition]
failregex = ^\s*\[error\] \d+#\d+: \*\d+ access forbidden by rule, client: <HOST>
            ^<HOST> - .* "(GET|POST|HEAD|PUT|DELETE|OPTIONS|PATCH).*" 403

ignoreregex =
```

The first line matches the error log — fail2ban strips the timestamp, leaving a line that starts with `[error]` (possibly preceded by whitespace, which `\s*` absorbs). No `datepattern` override is needed; fail2ban's default date detectors handle Nginx's `YYYY/MM/DD HH:MM:SS` format correctly. The key phrase `access forbidden by rule` catches every `deny all` block in your configuration: literal `/.env`, encoded `/%2eenv`, double-encoded `/%252eenv`, and any future encoding trick — all of which Nginx has already decoded and rejected before writing the log entry.

The second line is a fallback that matches the access log — catches 403 responses from other sources like `limit_req` rejections or application-level forbidden responses.

**Why `\s*` matters:** when fail2ban strips the timestamp, it can leave a single space at the start of the remaining text. Without `\s*`, the regex expects `[error]` at the very first character and misses. With it, the pattern is tolerant of whatever whitespace the date detector leaves behind.

:::info
**Real-world example: Why the default filter fails on encoded requests**

On the night of May 12, 2026, a scanner hit this server with a wave of URL-encoded requests designed to slip past naive path-matching filters:

```ini
GET /core/sql/database%2eenv HTTP/1.1
GET /src/config/%2eenv HTTP/1.1
GET /%2eenv%2eyml HTTP/1.1
GET /users/%2eenv%2ebak HTTP/1.1
GET /jenkins/%2eenv HTTP/1.1
GET /dev/%2eenv%2ejpg HTTP/1.1
GET /%2eenv%2elocal%2ejpg HTTP/1.1
GET /files/%2eenv%2ejpg HTTP/1.1
GET /customer/config%2eyaml HTTP/1.1
```

`%2e` is a URL-encoded dot — Nginx decodes it, matches it against your `deny all` rules, and returns a 403. The problem isn't Nginx blocking the request. The problem is that fail2ban never saw it happen.

Many distributions ship a default Nginx error filter that looks like this:

```ini
[INCLUDES]
before = nginx-error-common.conf

[Definition]
failregex = ^%(__prefix_line)saccess forbidden by rule, client: <HOST>

datepattern = {^LN-BEG}
```

There are three reasons this fails on encoded requests:

**1. The Normalization Gap** — Nginx normalizes the URI (decoding `%2e` into `.`) before checking security rules, which is why your `deny` rules correctly trigger a 403. But Nginx records the ** raw, unparsed request** in your logs. Your log file shows `/%2eenv`, not `/.env`. The regex never sees what Nginx saw.

**2. Literal String Matching** — Fail2ban is a text parser with no URL-decoding logic. To a regex engine, `%2e` is a four-character string. It will never match a literal dot `\.` in your pattern.

**3. Structural Brittleness** — The default regex `access forbidden by rule, client: <HOST>` is rigid. When an encoded request produces a longer log line with additional quoted fields, the `<HOST>` token can be pushed into a position the default regex doesn't account for. Fail2ban skips the line.

The explicit regex above solves all three: it matches the **outcome** (the forbidden-by-rule error or the 403 status code) rather than the shape of the request, so it works regardless of encoding.

**If you prefer to keep the `__prefix_line` approach** — some distributions patch it to handle timestamps. In that case, you can add a second failregex that specifically targets encoded attacks:

```ini
failregex = ^%(__prefix_line)saccess forbidden by rule, client: <HOST>
            ^%(__prefix_line)saccess forbidden by rule, client: <HOST>.*(%%25?2[eE]|%%25?2[fF]|%%00)
```

`%%25?2[eE]` catches `%2e`, `%2E`, and double-encoded `%252e`. `%%25?2[fF]` catches encoded slashes. `%%00` catches null-byte terminators. But this still inherits whatever prefix-matching quirks `__prefix_line` has on your system. The explicit regex above is the more reliable approach.
:::

### 5b. nginx-ratelimit — catches bots that exceed your PHP rate limit

Create `/etc/fail2ban/filter.d/nginx-ratelimit.conf`:

```bash
[Definition]
failregex = ^<HOST> - - .* 429
ignoreregex =
```

This matches HTTP 429 (Too Many Requests) responses in your access log — the signal your `limit_req` zone emits when a client exceeds the rate limit you'll configure in Step 6.

### 5c. nginx-404 — catches scanners probing non-existent paths at high speed

Create `/etc/fail2ban/filter.d/nginx-404.conf`:

```bash
[Definition]
failregex = ^<HOST> - - .* "(GET|POST|HEAD|PUT|DELETE|OPTIONS|PATCH) [^"]*" 404
ignoreregex =
```

This catches any 404 response. The threshold is set high enough in the jail config (Step 6) that normal visitors with a few broken links won't trigger it — only scanners firing off dozens of unique non-existent paths in a short window.

Once all three filters are in place, reload fail2ban to pick them up:

```bash
sudo systemctl reload fail2ban
sudo fail2ban-client status
```

<!-- pagebreak -->

### Step 6: Configure all jails

Create `/etc/fail2ban/jail.local`. This overrides the package defaults and survives updates. All four jails go in one file:

```ini
[DEFAULT]
ignoreip  = 127.0.0.1/8 ::1 YOUR_SERVER_IP YOUR_HOME_RANGE

# ── SSH brute-force jail ──────────────────────────────────
[sshd]
enabled   = true
port      = ssh
mode      = aggressive
filter    = sshd
logpath   = /var/log/auth.log

maxretry  = 3
findtime  = 3600
bantime   = 604800

# Incremental banning — doubles the ban duration on repeat offenses
bantime.increment = true
bantime.factor    = 2
bantime.formula   = ban.Time * (1<<(ban.Count if ban.Count<8 else 8))
# 4-week hard cap on exponential growth
bantime.maxtime   = 2419200   

action    = nftables-multiport[name=sshd, port="ssh", protocol=tcp]
            %(action_abuseipdb)s[abuseipdb_category="18,22"]

# ── Nginx forbidden-request jail ──────────────────────────
[nginx-forbidden]
enabled   = true
port      = http,https
filter    = nginx-forbidden
logpath   = /var/log/nginx/*error.log

maxretry  = 3
findtime  = 7200
bantime   = 604800

bantime.increment = true
bantime.factor    = 2
bantime.formula   = ban.Time * (1<<(ban.Count if ban.Count<8 else 8))
bantime.maxtime   = 2419200

action    = nftables-multiport[name=nginx-forbidden, port="80,443", protocol=tcp]
            %(action_abuseipdb)s[abuseipdb_category="19,21"]

# ── Rate-limit jail ───────────────────────────────────────
[nginx-ratelimit]
enabled   = true
port      = http,https
filter    = nginx-ratelimit
logpath   = /var/log/nginx/*.access.log
findtime  = 120
maxretry  = 5
bantime   = 86400
action    = nftables-multiport[name=nginx-ratelimit, port="80,443", protocol=tcp]

# ── 404-storm jail ────────────────────────────────────────
[nginx-404]
enabled   = true
port      = http,https
filter    = nginx-404
logpath   = /var/log/nginx/*.access.log
maxretry  = 15
findtime  = 120
bantime   = 7200
action    = nftables-multiport[name=nginx-404, port="80,443", protocol=tcp]
```

Add your own server IPs and trusted networks to `ignoreip` — you don't want to ban yourself during testing. Use CIDR notation for ranges (e.g., `2001:db8:abc::/48` for a home IPv6 prefix). The `ignoreip` in `[DEFAULT]` applies to all jails; you can override it per jail if needed.

### How the incremental banning works:

- **1st offense** — `ban.Time * 2` → ~2 weeks
- **2nd offense** — `ban.Time * 4` → ~4 weeks
- **3rd offense** — `ban.Time * 8` → ~8 weeks
- **8th+ offense** — `ban.Time * 256` → ~4 weeks (capped by `bantime.maxtime`)


The formula caps at 8 offenses to avoid integer overflow. A repeat offender escalates quickly — two hits in a week puts them at 4 weeks. Three hits, 8 weeks. At 8 hits they're capped at 4 weeks. Without a `bantime.maxtime`, the formula would grow without bound — reaching ~2.5 years at 8 offenses — which would eventually bloat the nftables set and permanently lock out IPs on dynamic address pools. This punishes persistent bots far more harshly than one-off scanners while giving legitimate users who fat-finger a password plenty of time to recover before their ban expires.

### Jail rationale at a glance:

:::cardgrid
:::card
**sshd**

3 failed auths in 1 hour → ~2 weeks (escalating)

Brute-force is always hostile. Incremental bans punish repeat offenders and report to AbuseIPDB.
:::
:::card
**nginx-forbidden**

3× 403 in 2 hours → ~2 weeks (escalating)

Hitting blocked paths is always hostile. Each offense reported to AbuseIPDB.
:::
:::card
**nginx-ratelimit**

5× 429 in 2 minutes → 1 day

Softer signal — aggressive browser prefetch or a shared office IP could trigger this once. Short ban keeps the penalty proportionate.
:::
:::card
**nginx-404**

15× 404 in 2 minutes → 2 hours

Weakest signal — broken links happen. But 15 unique 404s in two minutes is scanning, not browsing. Short ban breaks momentum without punishing real users.
:::
:::

### Configuring the PHP rate limit that feeds nginx-ratelimit:

Add a `limit_req` zone to your `php.conf` to throttle any PHP request regardless of response code. This catches bots that probe random framework paths (`/core/secrets/config%2ejson`, `/django/settings%2epy`) that fall through to your CMS and return 404 through the full PHP stack — consuming a worker and a database query each time.

```nginx
# In nginx.conf http { } block — alongside existing limit_req_zone definitions
limit_req_zone $binary_remote_addr zone=phpzone:10m rate=5r/s;

# In php.conf
location ~ \.php$ {
    limit_req zone=phpzone burst=10 nodelay;
    limit_req_status 429;
    limit_conn phplimit 5;
    try_files $uri =404;
    include fastcgi_params;
    fastcgi_pass unix:/var/run/php/php8.3-fpm.sock;
}
```

5 requests per second with a burst of 10. A legitimate browser loading a page with a few uncached assets stays under the burst. A bot firing 40 sequential probes at 2-second intervals stays under it too — but it can't speed up or go parallel without hitting the wall. The `limit_req_status 429` returns HTTP 429 (Too Many Requests) instead of the default 503, giving fail2ban an unambiguous signal.

**Why not use a keyword-based 404 filter instead?**  It's tempting to write a failregex that matches `config`, `settings`, or `env` in 404 paths. Don't. Legitimate visitors hit 404s containing those words — `/wp-content/uploads/2023/env-photo.jpg` that you deleted, `/config-guide/` that someone bookmarked three years ago. The filter can't distinguish a scanner probing `/core/secrets/config%2ejson` from a real user following a stale link. Rate limiting the PHP handler avoids false positives entirely — it caps everyone equally, and only bots that sustain an unreasonable request rate get banned.

**Why the 404-storm jail exists separately:**  Bots that probe random non-existent paths — `/swagger-ui.html`, `/actuator/env`, `/sitemap.xml` — generate 404s without ever hitting PHP (which would trigger a 429) and without hitting a `deny all` rule (which would trigger a 403). Real scanners like LeakIX fire off 30+ unique 404s in under a minute. The 404 jail's threshold — 15 unique 404s in 2 minutes — catches these without snagging normal traffic. The 2-hour ban is proportionate: long enough to break a scanner's momentum, short enough to not permanently lock out a legitimate user behind a misconfigured proxy.

<!-- pagebreak -->

### Step 7: The blacklist update script

Save this as `/usr/local/bin/update-abuse-blacklist.sh` and make it executable:

```bash
sudo chmod +x /usr/local/bin/update-abuse-blacklist.sh
```

```bash
#!/bin/bash
# update-abuse-blacklist.sh
# Fetches crowd-sourced IP blocklists and loads them into nftables.
# Run as a nightly cron job: 0 2 * * * /usr/local/bin/update-abuse-blacklist.sh

API_KEY="YOUR_ABUSEIPDB_API_KEY"

# --------------------------------------------------
# 1. Fetch Blacklists
# --------------------------------------------------

# AbuseIPDB — plaintext, top 10,000 entries at 90%+ confidence
ABUSE=$(curl -s -L -G "https://api.abuseipdb.com/api/v2/blacklist" \
    -d "plaintext=true" \
    -d "limit=10000" \
    -d "confidenceMinimum=90" \
    -H "Key: $API_KEY" \
    -H "Accept: application/json")

# Bitwire — community-maintained inbound threat lists (IPv4 + IPv6)
BITWIRE4=$(curl -s -L "https://raw.githubusercontent.com/bitwire-it/ip-blocklists/main/lists/inbound.txt")
BITWIRE6=$(curl -s -L "https://raw.githubusercontent.com/bitwire-it/ip-blocklists/main/lists/inbound-ipv6.txt")

# Spamhaus DROP/DROPv6 — industry-leading threat intelligence.
# EDROP was consolidated into DROP in April 2024; the EDROP fetch
# is included for backwards compatibility but returns the same data.
SPAM4=$(curl -s https://www.spamhaus.org/drop/drop.txt | grep -v "^;" | awk '{print $1}')
SPAM4_EXT=$(curl -s https://www.spamhaus.org/drop/edrop.txt | grep -v "^;" | awk '{print $1}')
SPAM6=$(curl -s https://www.spamhaus.org/drop/dropv6.txt | grep -v "^;" | awk '{print $1}')

# CINS Army — curated bad-IP list, free, no API key required
CINS4=$(curl -s http://cinsscore.com/list/ci-badguys.txt | grep -E "^[0-9]+\.")

# --------------------------------------------------
# 2. Combine and Deduplicate
# --------------------------------------------------
IPV4=$(printf "%s\n%s\n%s\n%s\n%s\n" "$ABUSE" "$BITWIRE4" "$SPAM4" "$SPAM4_EXT" "$CINS4" \
    | grep -E "^[0-9]" \
    | sort -u)

# If you're not using AbuseIPDB (no API key), remove the $ABUSE reference:
# IPV4=$(printf "%s\n%s\n%s\n%s\n" "$BITWIRE4" "$SPAM4" "$SPAM4_EXT" "$CINS4" \
#     | grep -E "^[0-9]" \
#     | sort -u)

IPV6=$(printf "%s\n%s\n" "$BITWIRE6" "$SPAM6" \
    | grep ":" \
    | sort -u)

# --------------------------------------------------
# 3. Update nftables Sets
# --------------------------------------------------

# Flush existing sets to start fresh
nft flush set inet f2b-table abuse-blacklist
nft flush set inet f2b-table abuse-blacklist6

# IPv4: validate with regex, sort, add in batches of 400
echo "$IPV4" | \
    grep -E "^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(/([0-9]|[12][0-9]|3[0-2]))?$" | \
    sort -u | \
    xargs -r -n 400 sh -c 'nft add element inet f2b-table abuse-blacklist { $(echo "$*" | tr " " ",") } 2>/dev/null' _

# IPv6: validate with regex, sort, add in batches of 400
echo "$IPV6" | \
    grep -E "^[0-9a-fA-F:]+(/[0-9]{1,3})?$" | \
    sort -u | \
    xargs -r -n 400 sh -c 'nft add element inet f2b-table abuse-blacklist6 { $(echo "$*" | tr " " ",") } 2>/dev/null' _

# --------------------------------------------------
# 4. Log Summary
# --------------------------------------------------
COUNT4=$(echo "$IPV4" | wc -l)
COUNT6=$(echo "$IPV6" | wc -l)

NGX_BANNED=$(fail2ban-client status nginx-forbidden | grep "Currently banned:" | awk '{print $NF}')
SSHD_BANNED=$(fail2ban-client status sshd | grep "Currently banned:" | awk '{print $NF}')

echo "[$(date)] Blacklists updated: $COUNT4 IPv4, $COUNT6 IPv6 entries loaded"
echo "[$(date)] Fail2ban — nginx-forbidden: $NGX_BANNED banned, sshd: $SSHD_BANNED banned"
```

The script fetches three sources:

**AbuseIPDB** — 10,000 worst offenders from the last 30 days at 90%+ confidence. A crowd-sourced database where thousands of sysadmins report abusive IPs. Consensus-driven: the more reporters flag an IP, the higher its confidence score.

**Bitwire** — An aggregator pulling from ~15 established upstream open-source threat intelligence feeds — including FireHOL, ThreatFox, IPSum, Tor exit node lists, C2IntelFeeds, and others. Updated every 2 hours. Covers both IPv4 and IPv6.

**Spamhaus DROP** — An industry-leading non-profit threat intelligence organization. The DROP (Don't Route Or Peer) list contains IP ranges Spamhaus has determined are so dangerous they should never be routed — hijacked netblocks, cybercriminal infrastructure, and the worst-of-the-worst traffic sources. (The EDROP list was consolidated into DROP in April 2024 and is now the same dataset.)

**CINS Army** — The Collective Intelligence Network Security project maintains a curated list of IP addresses that have been observed conducting malicious activity across the internet. Unlike AbuseIPDB's consensus model, CINS scores IPs based on a weighted algorithm that factors in the number of reports, the diversity of reporting sensors, and the severity of observed activity. The list is free, requires no API key, and is updated continuously. Because it's algorithmically scored rather than purely consensus-driven, it catches threats that other sources may not yet have flagged with high confidence — a useful complement to AbuseIPDB's 90% confidence floor.

**A note on the numbers:**  At the time of this writing, the four sources produce 23,426 IPv4 entries — but those entries represent over 4.5 million unique IPv4 addresses when you calculate the subnet coverage. Many entries are CIDR ranges covering huge swaths of address space: a single Spamhaus `/24` blocks 256 addresses, a `/17` blocks 32,768. On the IPv6 side, 94 entries translates to roughly 14 undecillion addresses when you factor in the subnets — a single `/48` covers an entire ISP-sized allocation, and the blacklist contains dozens. The entry count is modest. The address count is not.

Why batch at 400 entries? nftables processes `add element` commands atomically per batch. Dumping 10,000+ IPs as a single command can exceed kernel limits and time out. 400 at a time is a safe middle ground — fast, but won't choke the parser.

---

### Step 8: Schedule the update
Add a cron job that runs nightly — 2 AM is a quiet window and doesn't interfere with peak traffic:

```bash
# /etc/cron.d/abuse-blacklist
0 2 * * * root /usr/local/bin/update-abuse-blacklist.sh > /dev/null 2>&1
```

<!-- pagebreak -->

### Step 9: Enable and test

```bash
# Start and enable fail2ban
sudo systemctl enable fail2ban
sudo systemctl start fail2ban

# Check jail status
sudo fail2ban-client status
sudo fail2ban-client status sshd
sudo fail2ban-client status nginx-forbidden
sudo fail2ban-client status nginx-ratelimit
sudo fail2ban-client status nginx-404
```

To test the nginx-forbidden jail, trigger a 403 intentionally — request a blocked path from an external IP:

```bash
curl -I https://yoursite.com/wp-config.php
```

Repeat three times within 2 hours. Check that the IP appears in the banned list:

```bash
sudo fail2ban-client status nginx-forbidden
sudo nft list set inet f2b-table abuse-blacklist | head -20
```

Test the nginx-ratelimit jail by hitting a PHP endpoint rapidly:

```bash
for i in $(seq 1 20); do curl -s -o /dev/null -w "%{http_code}\n" https://yoursite.com/; done
```

After 15+ rapid requests you should see 429 responses. Check the jail:

```bash
sudo fail2ban-client status nginx-ratelimit
```

Verify the blacklist script works by running it manually once:

```bash
sudo /usr/local/bin/update-abuse-blacklist.sh
```

---

### Step 10: Production hardening

**Cloudflare and reverse proxies:**  If you use Cloudflare or any reverse proxy with `ngx_http_realip_module`, nginx gives you two client-address variables:

**`$remote_addr`** — The **real visitor IP** (overwritten by realip from `CF-Connecting-IP` or `X-Forwarded-For`).

**`$realip_remote_addr`** — The **proxy IP** — preserved original (Cloudflare's edge, your load balancer).

`$binary_remote_addr` is the compact binary form of `$remote_addr` — the visitor IP after realip processing. **This is the variable you want for per-visitor rate and connection limiting.**

If you accidentally key `limit_req_zone` on `$realip_remote_addr`, all visitors behind the same Cloudflare edge share one bucket. One bot burns the rate limit; legitimate visitors get throttled or 429'd. On a small site with only a few Cloudflare edge IPs, this silently collapses your rate limiting to a handful of shared buckets.

To verify which values your variables hold, add a temporary debug location and hit it through your proxy:

```nginx
location /debug-realip {
    allow YOUR_HOME_IP;
    deny all;
    default_type application/json;
    add_header X-Remote-Addr "$remote_addr" always;
    add_header X-RealIP-Remote-Addr "$realip_remote_addr" always;
    return 200 '{"remote_addr":"$remote_addr","realip_remote_addr":"$realip_remote_addr"}';
}
```

Hit it through Cloudflare and inspect the response headers. `X-Remote-Addr` should be your real IP; `X-RealIP-Remote-Addr` should be a Cloudflare IP. Remove the location after testing.

**SSH on systemd systems:**  Modern OpenSSH logs authentication failures from `sshd-session`, not `sshd`. If your server uses the systemd backend (the default on Debian/Ubuntu), add this to `/etc/fail2ban/jail.d/defaults-debian.conf`:

```ssh-config
[sshd]
backend = systemd
journalmatch = _SYSTEMD_UNIT=ssh.service + _COMM=sshd + _COMM=sshd-session
enabled = true
```

Without `sshd-session` in the match, fail2ban sees almost no authentication failures. **This requires a full restart** — `sudo systemctl restart fail2ban` — not a reload. A reload preserves the journal subscription; only a restart tears it down and re-establishes with the new match string.

---

**What this setup protects against**

**Daily blacklist (AbuseIPDB + Bitwire + Spamhaus + CINS Army)** — Known bad actors before they ever send a packet. ISP netblocks run by criminals, IPs with thousands of abuse reports, and addresses flagged across the community are dropped at the firewall before they reach Nginx.

**fail2ban (nginx-forbidden)** — Bots probing your specific site right now. Hitting `wp-config.php`, `xmlrpc.php`, `.env` files, and other protected paths triggers a 403, which fail2ban detects and bans on repeat — with each offense reported to AbuseIPDB.

**fail2ban (nginx-ratelimit)** — Bots that bypass forbidden rules by probing random framework paths that return 404 through the PHP stack. Rate limiting the PHP handler caps their throughput, and repeated 429s trigger a ban.

**fail2ban (nginx-404)** — Scanners that enumerate non-existent paths without hitting PHP or forbidden rules. High-speed 404 storms trigger a short ban, breaking the scanner's momentum without risking false positives for normal users.

**fail2ban (sshd)** — SSH brute-force attempts caught early, banned for escalating durations with the incremental formula, and reported to AbuseIPDB so other servers know about the attacker too.

The blacklist catches the drive-by scanner before it even reaches Nginx. fail2ban catches the targeted bot that's specifically probing your site. Together they cover both the generic noise and the directed attacks.
