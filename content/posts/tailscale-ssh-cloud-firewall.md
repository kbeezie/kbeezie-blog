---
title: "SSH Access Through Tailscale Behind a Cloud Firewall"
date: "2026-06-03 14:32:05"
summary: "Lock down SSH with Tailscale as your primary path — encrypted WireGuard mesh, accessible from anywhere without exposing a public port. Two direct fallbacks from known home IPs for when the mesh is down, enforced at the cloud firewall level. Three paths in. No port scanners allowed."
category: "security"
tags: [tailscale,ssh,hardening]
audit:
    summary: "This guide documents a three-path SSH access architecture using Tailscale as the primary mesh layer with direct IPv4 and IPv6 fallbacks, enforced at the cloud firewall level. The cloud firewall drops all SSH traffic except from known home IPs and Tailscale's WireGuard port — packets never reach the server kernel."
    lastAudit: "June 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    compatibility: "The cloud firewall rules apply to any provider with an infrastructure-level firewall — Linode Cloud Firewall, Vultr Firewall, DigitalOcean Cloud Firewall, AWS Security Groups, Hetzner Firewall. Tailscale is available for Linux, macOS, Windows, iOS, and Android. The sshd ListenAddress configuration works on any OpenSSH 7.0+ installation."
    updates:
    - date: "2026-06-03"
      text: "Initial publication — Tailscale SSH access architecture with cloud firewall enforcement. Covers the three-path model (home IPv4, home IPv6 /64, Tailscale WireGuard mesh), cloud firewall rule configuration, sshd ListenAddress setup for Tailscale interfaces, and the rationale for keeping a direct fallback path. Cross-linked to cloud firewall guide, reverse proxy guide, automated backups guide, Hardening SSH, and fail2ban."
---

Once your cloud firewall restricts web traffic to Cloudflare IPs, SSH is the last door left open to the world. You could restrict it to your home IP and call it done — the [cloud firewall guide](/blocking-direct-to-origin-access-with-a-cloud-firewall) suggests exactly that. But home IPs rotate. You travel. You need access from a phone on a coffee shop WiFi or a laptop on a hotel network. Opening SSH to every network you might use defeats the point of locking it down.

Tailscale solves this. It gives every device a static private IP on a WireGuard mesh network, accessible from anywhere, encrypted end-to-end, without exposing a public port. Combine it with direct SSH from known home IPs and you get three paths in — two direct for when the mesh is down, one mesh for when you're not home.

**What you need**

* Tailscale installed on the server and on every device you SSH from — free for personal use
* A cloud firewall at your provider — Linode Cloud Firewall, Vultr Firewall, DigitalOcean Cloud Firewall, or equivalent
* SSH already hardened — key-based authentication, non-default port, root login disabled. The [Hardening SSH](/hardening-ssh) guide covers the full setup
* Your home IPv4 and IPv6 prefix — the IPv6 /64 your ISP assigned you is typically static; the IPv4 may rotate but you can update the firewall rule when it does

---

### The three paths in

:::cardgrid
:::card
**Home IPv4**

Direct SSH from a known IP. No dependencies — works even if Tailscale is down, WireGuard won't start, or your mesh configuration is botched. If your ISP rotates IPv4 addresses, update the firewall rule when it changes.
:::
:::card
**Home IPv6 /64**

Direct SSH over IPv6 from your permanent prefix. ISPs rarely rotate IPv6 assignments — the /64 your provider delegated to you is likely static. Same zero-dependency fallback as IPv4, but without the rotation headache.
:::
:::card
**Tailscale**

SSH through the WireGuard mesh to the server's Tailscale IP. Works from anywhere — laptop, phone, tablet — without exposing a public SSH port to new IPs. Encrypted end-to-end. If the mesh is up, you're in.
:::
:::

Two direct paths for reliability. One mesh path for convenience. If Tailscale is down, you have direct access. If your home IPv4 changes, you have IPv6 and Tailscale. If all three fail simultaneously, something has gone so wrong that you're using your provider's emergency console anyway.

---

### Cloud firewall rules

Add these to your existing cloud firewall — the same one that restricts ports 80 and 443 to Cloudflare IP ranges from the [cloud firewall guide](/blocking-direct-to-origin-access-with-a-cloud-firewall/). If you haven't set up a cloud firewall yet, start there — the web traffic rules are the foundation. These SSH rules layer on top.

:::cardgrid
:::card
**SSH — single rule, multiple sources**

Protocol: TCPPort: `22` (or your custom SSH port)Sources: your home IPv4, your home IPv6 /64, `100.64.0.0/10`Action: AcceptThe `100.64.0.0/10` subnet covers every Tailscale mesh IP. Without it, the UDP handshake on port 41641 succeeds — WireGuard establishes the tunnel — but the actual SSH connection over TCP is dropped because the firewall hasn't whitelisted the source IP the connection is coming from. Most providers let you group multiple addresses under a single rule; list all three sources together. If your ISP rotates your IPv4, update that entry when it changes. The IPv6 /64 and Tailscale subnet are static.
:::
:::card
**Tailscale (WireGuard)**

Protocol: UDPPort: `41641`Source: All IPv4, All IPv6Action: AcceptWireGuard's default port. Opening this to the world is safe because WireGuard silently discards any packet that isn't encrypted and authenticated by a known peer key. No response, no handshake, no indication that anything is listening. To a port scanner, the port appears closed.
:::
:::card
**Default inbound policy**

Action: **DROP** Everything else — every port scanner, every botnet brute-forcing SSH on port 22, every probe from an IP you've never seen — is silently discarded at the hypervisor level. Your server's kernel never sees the packet.
:::
:::

Linode's Cloud Firewall groups addresses under a single rule — you add your home IPv4, home IPv6 /64, and optionally the server's own Tailscale IP as comma-separated sources on one Accept rule for the SSH port. Vultr and DigitalOcean work the same way. If your provider forces one address per rule, it takes three rules to cover the same paths — the logic is identical either way.

The cloud firewall operates at the hypervisor level. Dropped packets never reach your VM. The SSH brute-force attempts that fail2ban used to catch — the 77.83.39.x botnet campaign, the random VPS probing port 22 — never touch your server. fail2ban still runs on the host for defense in depth, but the volume of noise it processes drops dramatically. The [fail2ban guide](/fail2ban-nftables-blacklists/) covers the host-level configuration; the cloud firewall handles the outer perimeter.

---

### Make SSH listen on Tailscale

Your sshd is likely bound to your public IP and localhost. Tailscale connections arrive on the `tailscale0` interface with a `100.x.x.x` address, and sshd won't see them unless you tell it to listen there.

Check what sshd is currently listening on:

```bash
ss -tln | grep 22
```

If you don't see the Tailscale IP, add `ListenAddress` directives to `/etc/ssh/sshd_config`:

```text
# Public interfaces — IPv4 and IPv6
ListenAddress 0.0.0.0:22
ListenAddress [::]:22

# Tailscale mesh IP — add this line
ListenAddress 100.100.100.100:22
```

The `[::]:22` line ensures sshd accepts connections over IPv6 — if your home IPv4 rotates and you haven't updated the firewall rule yet, you can still SSH in directly over IPv6. Tailscale is IPv4-only for mesh IPs, so the Tailscale `ListenAddress` only needs an IPv4 entry. Test and reload:

```bash
sshd -t && systemctl reload sshd
```

Now sshd accepts connections on the public interfaces for direct access and on the Tailscale interface for mesh access. Combined with the cloud firewall rules, all three paths — home IPv4, home IPv6, and Tailscale — are open and listening.

<!-- pagebreak -->

### Test before you trust

Before removing any broader firewall rules, verify all three paths work from an external connection — not from within the server itself:

```bash
# Tailscale path — from any device on your mesh
ssh username@100.100.100.100 -p 22

# With MagicDNS enabled (if you set it up in Tailscale)
ssh username@servername -p 22

# Direct from home — force IPv4
ssh username@server.example.com -p 22 -4

# Direct from home — force IPv6
ssh username@server.example.com -p 22 -6
```

The `-4` and `-6` flags tell SSH to use only that protocol. If your domain has an A and AAAA record pointing to the server, you can test both paths without remembering raw IP addresses. If you use Cloudflare for DNS, make sure the hostname you use for SSH is unproxied — grey cloud. SSH doesn't work through Cloudflare's proxy, and a proxied record resolves to Cloudflare's IPs, not your server's. The cloud firewall would drop it. A dedicated subdomain like `randomname.example.com` with the cloud toggled grey handles this cleanly without affecting your website's proxied records. If any path fails, fix it before tightening the firewall. Keeping your current SSH session open in a separate terminal while testing is cheap insurance — if you lock yourself out, you can still revert from the existing session.

---

### Why not Tailscale-only?

It's tempting to allow only the Tailscale path and close direct SSH entirely. Tailscale authenticates every connection cryptographically. No port exposed to scanners. One path, one policy, simple.

The risk: if Tailscale is down — an update breaks the tunnel, a DERP relay is unreachable, your mesh configuration gets corrupted — you have no way in. The cloud provider's emergency console (Lish, VNC, serial console) still works, but that's a last resort, not a daily driver. Keeping one direct path from a known network is a seatbelt. You'll probably never need it. The one time you do, it saves you time.

If your home IP is truly static — a business connection with a fixed allocation, or an ISP that hasn't changed your address in years — the direct IPv4 rule is set-and-forget. If it rotates, the IPv6 /64 is the more stable direct path. Either way, one direct fallback plus Tailscale for everywhere else gives you convenience without painting yourself into a corner.

---

**No cloud firewall?**  If your provider doesn't offer an infrastructure-level firewall, you can still apply the same logic at the host level. Add your home IPv4, IPv6 /64, and the entire Tailscale subnet (`100.64.0.0/10`) to fail2ban's `ignoreip` directive in `/etc/fail2ban/jail.local`:

```ini
[DEFAULT]
ignoreip = 127.0.0.1/8 ::1
           203.0.113.50            # home IPv4
           2001:db8:abc:def::/64   # home IPv6 /64
           100.64.0.0/10           # Tailscale mesh subnet
```

This doesn't stop bots from reaching your SSH port — the packets still hit your server, sshd still rejects them, and fail2ban still processes the logs. What it does is guarantee that fail2ban never bans an IP you use. You still get the brute-force protection for every other address on the internet, and you never lock yourself out because you mistyped a password or a key didn't load. The [fail2ban guide](/fail2ban-nftables-blacklists/) covers `ignoreip` in the jail configuration section. It's not as clean as a cloud firewall — your server still does the work of rejecting the connections — but it's available everywhere, costs nothing, and takes thirty seconds to configure.

### Where this fits

Tailscale shows up in a few places across this site — each article covers a different use for the same mesh network:

* The [reverse proxy guide](/reverse-proxy-wordpress-home-server/) uses Tailscale to tunnel PHP requests from a VPS to a home server without exposing the home IP. Same WireGuard mesh, different application.
* The [automated backups guide](/automated-off-site-backups-rclone/) uses Tailscale for SFTP-based rclone backups to a home server. The Tailscale IP is the backup target.
* The [cloud firewall guide](/blocking-direct-to-origin-access-with-a-cloud-firewall/) covers the web traffic lockdown — ports 80 and 443 restricted to Cloudflare IPs. This article is the SSH companion to that one.
* The [Hardening SSH](/hardening-ssh/) guide covers key-based authentication, sshd_config lockdown, and fail2ban integration — the host-level security that sits behind the cloud firewall rules.
