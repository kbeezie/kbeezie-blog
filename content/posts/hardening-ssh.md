---
title: "Hardening SSH on Linux"
date: "2026-05-11 20:21:51"
summary: "A practical guide to locking down SSH access: Ed25519 keys, sshd_config hardening, fail2ban, port changing, and key management for single-admin servers."
category: "security"
tags: [fail2ban,hardening,security]
audit:
    summary: "This guide is maintained as part of a modular, SSL-first framework. Each configuration is audited for production stability and modern security standards."
    lastAudit: "May 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    updates:
    - date: "2026-05-21"
      text: "Production audit — verified all sshd_config directives against OpenSSH 9.9 (Debian Trixie). Added link to the full fail2ban + nftables guide for production SSH banning with incremental penalties, AbuseIPDB reporting, and crowd-sourced blacklists. Converted authorized_keys options table to card layout for mobile readability."
---

SSH is your primary door into a server — and the most heavily probed port on the internet. Before you worry about Nginx or PHP, lock this down first. If someone can guess your root password, nothing else matters.

**Disclaimer:**  This guide is for single-admin servers. Multi-user environments and shared hosting bring additional concerns that aren't covered here.

---

### Step 1: Create an unprivileged user

If your server was provisioned with only a root account, create a regular user before disabling root login. On Debian/Ubuntu:

```bash
useradd -m -s /bin/bash yourusername
passwd yourusername
```

On RHEL/Fedora:

```bash
useradd -m yourusername
passwd yourusername
```

Verify you can log in as this user and `sudo -i` or `su -` to root before proceeding.

---

### Step 2: Generate an SSH key pair

On your local machine (macOS, Linux, or WSL):

```bash
ssh-keygen -t ed25519 -C "your-comment-here"
```

Ed25519 is the current best choice — faster than RSA, smaller key size, and not vulnerable to the side-channel concerns that affect ECDSA. Avoid RSA below 3072 bits and avoid DSA entirely (deprecated in OpenSSH 7.0+).

This creates two files:

* `~/.ssh/id_ed25519` — Your private key. Never share this. Set a strong passphrase on it.
* `~/.ssh/id_ed25519.pub` — Your public key. This goes on servers you want to access.

---

### Step 3: Copy your public key to the server

```bash
ssh-copy-id yourusername@yourserver.com
```

If your server doesn't have `ssh-copy-id`, do it manually:

```bash
cat ~/.ssh/id_ed25519.pub | ssh yourusername@yourserver.com \
  "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

Test the key login before disabling password authentication:

```bash
ssh -i ~/.ssh/id_ed25519 yourusername@yourserver.com
```

---

### Step 4: Harden sshd_config

Edit `/etc/ssh/sshd_config`. Make a backup first:

```bash
cp /etc/ssh/sshd_config /etc/ssh/sshd_config.bak
```

Apply these changes one at a time, reloading `sshd` and testing after each:

```ssh-config
# Disable root login entirely
PermitRootLogin no

# Disable password authentication (public key only)
PasswordAuthentication no

# Disable empty passwords
PermitEmptyPasswords no

# Disable challenge-response (sometimes used as a fallback by PAM)
ChallengeResponseAuthentication no

# Only allow specific users to log in via SSH
AllowUsers yourusername

# Limit authentication attempts per connection
MaxAuthTries 3

# Reduce the login grace period (default 120 seconds is generous)
LoginGraceTime 30

# Disable X11 forwarding unless you specifically need it
X11Forwarding no

# Disable SSH protocol 1 (only protocol 2 is supported on modern systems)
Protocol 2

# Drop idle connections after 5 minutes of inactivity
ClientAliveInterval 300
ClientAliveCountMax 0
```

After each set of changes, run `sshd -t` to verify your config has no syntax errors, then reload:

```bash
sshd -t && systemctl reload sshd
```

Keep your current SSH session open during testing — open a second terminal to try logging in with the new settings. If you lock yourself out, you can still revert from the first session.

<!-- pagebreak -->

### Step 5: Change the SSH port (optional)

Moving off port 22 won't stop a determined attacker, but it cuts automated bot noise by 90%+. In `sshd_config`:

```ssh-config
# Listen on the new port first, keep 22 as a safety net
Port 22
Port 2222
```

Reload `sshd`, verify the new port accepts connections, then remove the `Port 22` line and reload again.

If you use a firewall, open the new port:

```bash
# ufw
sudo ufw allow 2222/tcp
sudo ufw delete allow 22/tcp

# firewalld
sudo firewall-cmd --add-port=2222/tcp --permanent
sudo firewall-cmd --remove-port=22/tcp --permanent
sudo firewall-cmd --reload
```

Remember to update your `~/.ssh/config` on your local machine with the new port.

---

### Step 6: Set up fail2ban for SSH

fail2ban watches your logs and temporarily bans IPs that show malicious behavior — repeated failed logins, probe patterns, and so on. For a basic setup that gets you running quickly:

```bash
# Install fail2ban
sudo apt install fail2ban      # Debian/Ubuntu
sudo dnf install fail2ban      # RHEL/Fedora
```

Create a local jail override so your settings survive package updates:

```ini
# /etc/fail2ban/jail.local
[sshd]
enabled = true
port    = 2222              # Change to your actual SSH port
bantime = 3600              # Ban for 1 hour
findtime = 600              # Count failures within 10 minutes
maxretry = 3                # Allow 3 attempts before banning
```

If you kept SSH on port 22, omit the `port` line — the default matches the standard port. Enable and start fail2ban:

```bash
sudo systemctl enable fail2ban
sudo systemctl start fail2ban
```

Check its status:

```bash
sudo fail2ban-client status sshd
```

This is a minimal setup — one-hour bans, no incremental escalation. For a production configuration with nftables (instead of iptables), incremental banning that doubles penalties on repeat offenders, AbuseIPDB reporting so other servers know about your attackers, and crowd-sourced blacklists that drop known-bad IPs before they reach SSH, see the [fail2ban with nftables and crowd-sourced blacklists](/fail2ban-nftables-blacklists) guide.

---

### Step 7: Lock down authorized_keys

You can restrict what a key is allowed to do by adding options to `~/.ssh/authorized_keys`. Prefix the key line with comma-separated options:

```bash
# Restrict this key to a specific command only (no shell access)
command="/usr/local/bin/backup.sh",no-port-forwarding,no-X11-forwarding ssh-ed25519 AAAAC3...

# Restrict this key to connections from a specific IP
from="203.0.113.50" ssh-ed25519 AAAAC3...

# Combine both
from="203.0.113.50",command="/usr/local/bin/backup.sh",no-port-forwarding ssh-ed25519 AAAAC3...
```

:::cardgrid
:::card
`from="IP"`

Only allow connections from this address
:::
:::card
`command="cmd"`

Run this command instead of a shell — great for automated scripts
:::
:::card
`no-port-forwarding`

Prevent SSH tunneling through this connection
:::
:::card
`no-agent-forwarding`

Prevent the client from using SSH agent forwarding
:::
:::card
`no-X11-forwarding`

Block X11 forwarding
:::
:::

---

### Step 8: Set up ~/.ssh/config on your local machine

Instead of typing long commands every time, create `~/.ssh/config`:

```ssh-config
Host myserver
    HostName yourserver.com
    Port 2222
    User yourusername
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes

Host linode
    HostName 104.200.20.169
    User root
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
```

Now you connect with just:

```bash
ssh myserver
```

`IdentitiesOnly yes` prevents SSH from offering keys from your agent that don't match — useful if you have multiple keys and some servers reject you for too many failed attempts before the right key is found.

---

### Step 9: Multi-hop connections with ProxyJump

If you need to reach a server behind a bastion host or jump box, avoid SSH agent forwarding. Use `-J` instead:

```bash
ssh -J bastionuser@bastion.example.com targetuser@10.0.0.5
```

Or in `~/.ssh/config`:

```ssh-config
Host bastion
    HostName bastion.example.com
    User bastionuser

Host internal
    HostName 10.0.0.5
    User targetuser
    ProxyJump bastion
```

Agent forwarding (`-A`) exposes your agent socket to the intermediate host — anyone with root on the bastion can use your keys while you're connected. ProxyJump tunnels the connection without exposing your credentials.

---

### Going Further

* **Two-Factor Authentication:** `google-authenticator-libpam` or FIDO2 hardware keys via `sshd_config` `AuthenticationMethods`
* **Port Knocking:** `knockd` keeps the SSH port closed until a specific sequence of connection attempts is received
* **Single Packet Authorization:** `fwknop` sends a single encrypted packet to open the port — more advanced and harder to detect than port knocking
* **SSH certificates:**  OpenSSH supports signed host and user certificates for environments with many servers

---

### Troubleshooting: I Locked Myself Out

If you still have a session open, revert your changes and reload `sshd`. If not, most VPS providers offer a web-based console or rescue mode that bypasses SSH entirely — use that to fix `/etc/ssh/sshd_config` and restart the service.

---

### Where this fits

SSH hardening is the first layer. The guides below build on it:

* The [fail2ban + nftables guide](/fail2ban-nftables-blacklists/) adds reactive banning — when a bot fails authentication too many times, fail2ban blocks the IP at the firewall. Works alongside the sshd_config settings here.
* The [cloud firewall guide](/blocking-direct-to-origin-access-with-a-cloud-firewall/) moves the perimeter to the hypervisor level — SSH is only reachable from known IPs. Packets from unknown addresses never touch your server.
* The [Tailscale SSH guide](/tailscale-ssh-cloud-firewall/) replaces the open-to-all SSH port with a WireGuard mesh — access from anywhere without exposing a public port, with direct IP fallbacks for when the mesh is down.
