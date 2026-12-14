---
title: "Blocking Direct-to-Origin Access with a Cloud Firewall"
date: "2026-05-29 18:36:36"
summary: "Stop port scanners and direct-to-IP attacks before they reach your server. A stateless cloud firewall — free on most providers — drops all traffic on ports 80 and 443 that doesn't originate from Cloudflare's IP ranges. Includes the certificate renewal caveat: every domain on your Let's Encrypt certificate must be proxied, or renewal breaks."
category: "security"
tags: [cloudflare,hardening,security]
audit:
    summary: "This guide documents a cloud firewall configuration that drops all direct-to-origin web traffic, allowing only Cloudflare-proxied requests and SSH on a custom port to reach the server. The architecture is portable across any provider with an infrastructure-level firewall."
    lastAudit: "June 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "The cloud firewall rules described here apply to Linode Cloud Firewall, Vultr Firewall, DigitalOcean Cloud Firewall, AWS Security Groups, and Hetzner Firewall — any provider that offers stateless or stateful packet filtering at the infrastructure layer. Cloudflare IP ranges are current as of publication; ranges change infrequently but should be verified against [cloudflare.com/ips](https://www.cloudflare.com/ips/)."
    updates:
    - date: "2026-05-28"
      text: "Initial publication — cloud firewall architecture for blocking direct-to-origin access, including loopback nginx configuration, certificate renewal considerations for multi-domain Let's Encrypt certificates with unproxied subdomains, and verification commands. Cross-linked to Cloudflare Edge Configuration, Cloudflare Real IP, fail2ban, Hardening SSH, Let's Encrypt, and Securing Nginx and PHP guides."
---

A bot that discovers your server's real IP address can bypass Cloudflare entirely — hitting your origin directly on ports 80 and 443 without passing through a single Cloudflare security check. Your nginx `deny all` rules still catch the request when it arrives, but the request still arrives. The connection is accepted, the request parsed, the response sent. A cloud firewall stops that traffic before your server ever sees the TCP handshake.

This is not a replacement for nginx-level blocking or Cloudflare's edge protections. It's a layer between them — a stateless packet filter at the infrastructure level that drops traffic from anyone who isn't Cloudflare. Your server becomes invisible to port scanners, botnets, and attackers probing IP ranges directly. The only path in is through Cloudflare's proxy network.

**Don't use Cloudflare?**  The principle still applies. Close every port you don't use. If you run a web server and SSH, that's three open ports — 80, 443, and 22 (or a custom SSH port). Everything else stays dropped. Most cloud images ship with services listening on ports you didn't even realize were open. A cloud firewall with a default DROP policy costs nothing on most providers and means your server never has to accept, parse, or log garbage traffic on ports you never intended to expose.

**Prerequisites**

* A cloud provider that offers a configurable firewall at the infrastructure layer — Linode Cloud Firewall, Vultr Firewall, DigitalOcean Cloud Firewall, AWS Security Groups, or equivalent
* All domains proxied through Cloudflare (orange cloud) — if any subdomain on your certificate uses DNS-only mode, certificate renewal will break. The Certbot section below explains why and how to fix it
* Real visitor IPs restored via `ngx_http_realip_module` — the [Cloudflare Real IP](/cloudflare-real-ip-nginx/) guide covers the full setup
* SSH hardened and running on a non-default port — the [Hardening SSH](/hardening-ssh/) guide walks through key auth, port changes, and sshd_config lockdown

---

### Why direct IP attacks matter

Cloudflare publishes its IP ranges publicly. So do most CDNs. An attacker who wants to bypass Cloudflare's DDoS protection, WAF rules, or bot detection doesn't need to find a vulnerability — they just need to find your origin IP. Common discovery methods include:

* **DNS history databases** — services that archive historical DNS records. If your domain ever pointed directly to your server before you added Cloudflare, the IP is in those databases permanently
* **Shodan and Censys** — search engines that scan the entire IPv4 space and index SSL certificates. Your origin cert's Common Name or SAN entries can tie it back to your domain
* **Outbound connections** — if your server sends email, makes API calls, or loads external resources, those outbound packets contain your origin IP in the TCP header

Once an attacker has your IP, they can send requests directly to `https://203.0.113.50` with a `Host: example.com` header. No Cloudflare. No WAF. No managed challenges. Just your nginx config and whatever defenses you built at the origin.

Nginx handles it — your `deny all` rules drop the obvious probes, your rate limiting throttles the rest, your fail2ban jails catch repeat offenders. But that's the point: your server is still doing the work. Accepting the TCP connection, parsing the HTTP request, matching it against location blocks, and returning a 403 burns CPU cycles, eats a small amount of bandwidth, and occupies a worker connection that could be serving a legitimate visitor. One bot doing this at scale — thousands of requests per hour — adds up.

<!-- pagebreak -->

### What the cloud firewall does differently

A cloud firewall operates at the network edge of your provider's infrastructure. It processes packets before they reach your virtual machine. The key behaviors:

* **Stateless filtering** — matches source IP against your allowlist and drops everything else. No connection tracking, no state tables to exhaust
* **Silent drop** — a DROP rule sends no response. No RST packet, no ICMP unreachable, nothing. To the scanner, your IP appears to not exist. The connection times out after the scanner's default timeout — typically 30 to 60 seconds — during which it can't move on to the next target
* **No server resource consumption** — nginx never sees the packet. No worker connection, no log entry, no CPU cycle spent

A cloud firewall is not an application-layer filter. It can't inspect HTTP headers, block specific URIs, or evaluate request methods. Those jobs belong to Cloudflare at the edge and nginx at the origin. The cloud firewall does exactly one thing: it answers the question "is this IP allowed to talk to my server at all?"

---

### Step 1: Cloud firewall rules

Linode's (Akami) Cloud Firewall is free — no additional cost beyond the instance itself. Vultr, DigitalOcean, and Hetzner all include firewall services at no charge. For a zero-cost layer that drops unwanted traffic before it touches your server's kernel, there's no reason not to use it.

Create a cloud firewall and attach it to your instance. The rules below use the Linode Cloud Firewall interface as a reference, but the logic translates to any provider — inbound rules, outbound rules, and a default policy.

**Inbound rules**
:::cardgrid
:::card
**HTTP — port 80**

Protocol: TCPPorts: `80`Sources: Cloudflare's IPv4 and IPv6 ranges onlyAction: AcceptCloudflare's official IP ranges are published at [cloudflare.com/ips](https://www.cloudflare.com/ips/). Add every range — 15 IPv4 CIDR blocks and 7 IPv6 blocks as of publication.
:::
:::card
**HTTPS — port 443**

Protocol: TCPPorts: `443`Sources: Cloudflare's IPv4 and IPv6 ranges onlyAction: AcceptSame IP ranges as port 80. Cloudflare connects to your origin over HTTPS in Full (Strict) mode — this rule is the only path for web traffic.
:::
:::card
**SSH — custom port**

Protocol: TCPPorts: `22` (or your custom SSH port)Sources: Any IPv4/IPv6 (or restrict to home/office)Action: AcceptSSH stays open to all networks. You need to reach this server from anywhere — home, office, hotel WiFi, VPN exit node. `fail2ban` on the host handles brute-force mitigation, not the firewall. If you only ever SSH from a static home or office IP, restrict the sources to that address — it's a free second layer. For locking SSH down further — replacing the open-to-all approach with a Tailscale mesh layer that keeps direct paths as fallbacks — the [Tailscale SSH guide](/tailscale-ssh-cloud-firewall/) covers the three-path architecture with cloud firewall enforcement. The [Hardening SSH](/hardening-ssh/) guide covers both approaches.
:::
:::card
**Default inbound policy**

Action: **DROP** Any packet that doesn't match one of the three rules above is silently discarded. No response, no timeout negotiation, no indication that a server exists at this address.
:::
:::

**Outbound rules**

Outbound traffic typically uses the default ACCEPT policy — your server can initiate connections to any destination. If you want to lock this down further, restrict outbound to ports 80 and 443 for package updates and API calls, plus your custom SSH port for administrative use. The default ACCEPT policy is reasonable for most setups. For monitoring outbound connections from PHP — catching compromised plugins that phone home — the [Squid proxy guide](/detecting-compromised-php-squid-proxy/) covers forcing all PHP-FPM traffic through a local proxy with domain blocklists and connection auditing.

Once applied, test immediately from an external connection. If you locked yourself out of SSH, your provider's web console (Lish, VNC, serial console) still works — the cloud firewall operates outside the VM.

---

### Step 2: Nginx loopback for internal processes

Your server's own cron jobs, health checks, and renewal scripts make HTTP requests to itself. If those requests resolve to your public IP, the cloud firewall drops them — they don't originate from a Cloudflare IP. The fix is to ensure internal requests use the loopback interface.

Your HTTPS server blocks already listen on the standard ports. The HTTP catch-all redirect needs to explicitly bind to loopback so internal processes can reach it without leaving the server:

```nginx
# HTTP-to-HTTPS redirect — binds loopback for internal processes
server {
    listen 127.0.0.1:80;
    listen [::1]:80;

    listen 80;
    listen [::]:80;

    server_name _;
    return 301 https://$host$request_uri;
}
```

The `listen 127.0.0.1:80` and `listen [::1]:80` directives ensure that requests originating from the server itself — certbot renewal validations, wp-cron, monitoring scripts — hit the redirect on the loopback interface. Those packets never touch the cloud firewall. The standard `listen 80` and `listen [::]:80` directives handle external traffic that arrives via Cloudflare.

---

### Step 3: The certificate renewal gotcha

Let's Encrypt validates domain ownership by making an HTTP request to a specific path on your server. The validation servers use their own IP addresses — not Cloudflare's. If your cloud firewall drops all non-Cloudflare traffic on ports 80 and 443, certificate renewal fails.

The safeguard is Cloudflare's proxy. When every domain on your certificate is proxied (orange cloud), Let's Encrypt resolves the domain to Cloudflare's IPs, Cloudflare forwards the request to your origin, and the request arrives from a Cloudflare IP — passing the firewall check. The validation succeeds.

If any subdomain on a multi-domain certificate is DNS-only (grey cloud), renewal breaks. Example: you have a certificate covering `example.com`, `www.example.com`, and `ssh.example.com`. The first two are proxied. `ssh.example.com` points directly to your server for SSH hostname resolution — it's grey-clouded. During renewal, Let's Encrypt tries to validate `ssh.example.com` and hits your origin IP directly. The cloud firewall drops the request. Renewal fails across the entire certificate.

The fix: keep DNS-only subdomains on a separate certificate, or remove them from the multi-domain certificate entirely:

```bash
# Remove an unproxied subdomain from the certificate
certbot certonly --webroot -w /var/www/html \
  -d example.com -d www.example.com -d blog.example.com
```

After the change, verify every domain on the certificate is proxied through Cloudflare. Run a renewal dry-run to confirm:

```bash
certbot renew --dry-run
```

If the dry-run succeeds, automatic renewal will work. If it fails, check which domain caused the failure and verify its Cloudflare DNS record is set to proxied (orange cloud). The full Certbot configuration — webroot authentication, renewal hooks, and shared webroot directories — is covered in the [Let's Encrypt guide](/letsencrypt-certbot-without-nginx-plugin/).

<!-- pagebreak -->

### Verification

From a machine outside your trusted networks — a mobile hotspot, a VPN exit node you don't control, or a friend's connection — test each path:

```bash
# 1. Web traffic through Cloudflare — should return your site
curl -sI https://example.com | head -1
# Expected: HTTP/2 200

# 2. Direct IP on port 443 — should time out
curl -sI --connect-timeout 10 https://203.0.113.50 -H "Host: example.com"
# Expected: curl: (28) Connection timed out after 10000 milliseconds

# 3. Direct IP on port 80 — should time out
curl -sI --connect-timeout 10 http://203.0.113.50 -H "Host: example.com"
# Expected: curl: (28) Connection timed out after 10000 milliseconds

# 4. SSH on custom port — should prompt for authentication
ssh -p 2264 user@example.com
# Expected: password or key prompt
```

The timeout is the important result. A connection refused (RST packet) would confirm a server exists at that address. A timeout means the firewall dropped the SYN packet silently — the scanner gets nothing back and can't distinguish your IP from an address with nothing behind it.

For a full appliance-level health check, combine this with the one-liner from the [Cloudflare Edge Configuration](/cloudflare-edge-configuration/) guide — nginx status, PHP-FPM status, certificate expiry, and HSTS presence across all domains.

---

### What this doesn't replace

The cloud firewall is one layer. Each layer below it remains essential:

:::cardgrid
:::card
**Cloudflare edge rules**

Managed Challenges and custom WAF rules stop bots at the DNS level before traffic reaches the cloud firewall. Covered in the [Cloudflare Edge Configuration](/cloudflare-edge-configuration/) guide.
:::
:::card
**Nginx deny rules**

If a request does reach nginx — from Cloudflare or from a trusted internal process — the `deny all` blocks on sensitive paths, hidden files, and known attack patterns are your defense in depth. Covered in [Securing Nginx and PHP](/securing-nginx-php/) and the CMS installation guides.
:::
:::card
**fail2ban + nftables**

Host-level intrusion prevention for SSH brute-force and repeat offenders that do pass through Cloudflare. Covered in the [fail2ban guide](/fail2ban-nftables-blacklists/).
:::
:::card
**Real IP restoration**

Without `real_ip_header CF-Connecting-IP`, every request in your access logs appears to come from Cloudflare. Rate limiting and fail2ban are blind without it. Covered in the [Cloudflare Real IP](/cloudflare-real-ip-nginx/) guide.
:::
:::

---

### Provider notes

This guide uses Linode's Cloud Firewall as the reference implementation, but the same architecture works on any provider with a firewall at the infrastructure layer:

* **Vultr Firewall** — per-instance firewall groups, similar rule structure, supports CIDR sources
* **DigitalOcean Cloud Firewall** — applied per-instance or per-tag, same inbound/outbound rule model
* **AWS Security Groups** — stateful by default (return traffic is automatically allowed), but the same allowlist approach applies. Use Security Group rules with Cloudflare's CIDR ranges as sources
* **Hetzner Firewall** — stateless, applied per-server, supports up to 10 rules per direction. Cloudflare's 22 ranges fit within the limit if you combine adjacent IPv4 blocks where possible

The principles are identical: restrict ports 80 and 443 to Cloudflare's published IP ranges, keep SSH on a custom port open to the world with host-level fail2ban protection, and set the default inbound policy to DROP. Everything else is provider-specific syntax.

**Don't use Cloudflare?**  The default-inbound-DROP posture is still worth it. Keep open only the ports you know you use. If you run a web server, that's 80 and 443. If you SSH in, that's 22 or a custom port. Everything else — mail ports, database ports, random services that shipped with the distribution image — stays closed. The traditional VPS assumption of "leave everything open and let the kernel sort it out" means your server accepts connections on ports you didn't even realize were listening. A cloud firewall that drops everything except the two or three ports you explicitly allow is a zero-cost, zero-maintenance win regardless of whether Cloudflare is in the picture.
