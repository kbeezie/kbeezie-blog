---
title: "Automated Off-Site Backups with rclone"
date: "2026-06-02 07:54:43"
summary: "rclone to Proton Drive, a home server over Tailscale, or any provider that speaks SFTP — with cron scheduling, age-based pruning, and a reminder that cloud convenience is not a backup strategy. One dump per database, one target automatic, one independent. What to back up, what to skip, and why provider snapshots aren't the same thing."
category: "security"
tags: [security,cli,hardening]
audit:
    summary: "This guide documents a two-target backup strategy using rclone with Proton Drive and a home server over Tailscale SFTP. The approach is portable to any rclone-supported remote — the principles of redundancy, automated cron scheduling, and local-plus-cloud targeting apply regardless of which providers you choose."
    lastAudit: "June 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    compatibility: "rclone is available for Linux, macOS, Windows, and FreeBSD. The SFTP backend works with any SSH server. Proton Drive support requires rclone 1.63+. Backblaze B2, rsync.net, and Hetzner Storage Box are supported natively. The cron scheduling patterns and `--transfers 1` tuning are VPS-agnostic."
    updates:
    - date: "2026-06-06"
      text: "Added `systemd-run` CPU quota as an alternative to `--transfers 1` for controlling rclone resource usage (credit: [u/otnuzb](https://www.reddit.com/user/otnuzb/) on Reddit). Added encryption note — Proton Drive encrypts at rest, but other remotes benefit from rclone's `crypt` backend for client-side encryption before upload."
    - date: "2026-06-04"
      text: "Added an rsync alternative for SSH-accessible backup targets — delta transfers for readers whose destination runs an SSH server. Covers the one-liner command, the `--delete` trade-off, and the difference between syncing a live directory vs. pushing dated staging folders."
    - date: "2026-05-29"
      text: "Initial publication — rclone backup strategy covering Proton Drive and home server SFTP remotes, cron layering with nightly job scheduling, age-based remote pruning, provider comparison for backup targets, and guidance on what to include and exclude from backups."
---

If your VPS disappeared tomorrow — hardware failure, provider outage, accidental `rm -rf` — what would you lose? Database content, nginx snippets you spent hours tuning, site uploads, configuration files you haven't touched in six months and forgot existed. Backups are the least glamorous part of running a server and the one you'll regret skipping the moment you need them.

I use two targets: Proton Drive for automated nightly backups (I pay for 1 TB, might as well use it), and a home server for manual or scripted pulls over Tailscale. These aren't my only backups — just the two that fit into the scope of this article. The cloud copy is convenient — it runs on cron, it's off-site, it's there when I forget to pull manually. The home server copy is local, fast to restore from, and not dependent on a third party keeping their service alive. If Proton Drive vanished tomorrow, I still have the basement. If the basement floods, I still have Proton. The principle isn't about these two specifically. It's about not having a single point of failure, and not confusing convenience with safety.

**What you need**

* rclone installed on the VPS — available in every major package manager
* A backup directory on the VPS containing whatever you want to back up — database dumps, nginx snippets, site files
* At least one remote storage target configured in rclone — Proton Drive, SFTP to a home server, rsync.net, Hetzner Storage Box, Backblaze B2, any S3-compatible service
* SSH key configured if your target is SFTP — the [Hardening SSH](/hardening-ssh) guide covers key generation and authorized_keys setup

---

### Step 1: Install rclone and configure remotes

```bash
# Install rclone
sudo apt install rclone

# Run the interactive config
rclone config
```

rclone's interactive config prompts you to add a remote, choose a backend type, and provide credentials. Here's how to set up the two remotes I use.

**Remote 1: Home server over Tailscale (SFTP)**

Select `sftp` as the backend type. rclone asks for the host, username, and authentication method. The critical bit: when asked for the SSH key, provide the **path to your private key file** — do not paste the key contents inline. rclone supports two mutually exclusive options: `key_file` (a path on disk) and `key_pem` (the key itself pasted as a single-line string with `\n` escapes). You pick one. The file path is simpler, easier to rotate, and avoids the formatting headache of escaping a multi-line key into one line:

```text
name: homebackup
type: sftp
host: 100.100.100.100       # Tailscale IP of the home server
user: username
port: 22                    # or your custom SSH port
key_file: /root/.ssh/id_ed25519
# Leave key_pem blank — key_file takes precedence
# Leave pass blank — key_file handles authentication
shell_type: unix
```

The host is the home server's Tailscale IP — a static address that works regardless of dynamic home IPs or ISP changes. If you haven't set up Tailscale between the VPS and home server, the [reverse proxy guide](/reverse-proxy-wordpress-home-server) covers the install and connection — the same network setup works for backups. If you prefer a dedicated backup provider instead of your own hardware, skip to the [target comparison](/automated-off-site-backups-rclone/page/2/#backup-targets) later in this article.

**Remote 2: Proton Drive**

Select `protondrive` as the backend type. rclone walks through authentication: your Proton email address, account password, and — if two-factor authentication is enabled — a current 2FA code. rclone stores encrypted credentials in its config file and uses OAuth-style token refresh on subsequent connections. The interactive prompts handle all of it:

```text
name: proton
type: protondrive
username: your-proton-account@example.com
password: *** (encrypted at rest in rclone.conf)
2fa: ****** (one-time code during setup only)
```

After configuration, both remotes appear in `rclone listremotes`:

```bash
rclone listremotes
# homebackup:
# proton:
```

Test each remote before relying on it in cron:

```bash
# Test connectivity without listing your entire remote
rclone lsd homebackup: --max-depth=1
rclone lsd proton: --max-depth=1
```

`rclone lsd` lists only directories, and `--max-depth=1` limits it to the top level — a quick connectivity check that doesn't recursively enumerate every file you've ever backed up. If the remote is reachable and authenticated, you'll see the top-level folders. If not, rclone returns an error. For a deeper spot-check, drop the depth flag or use `rclone ls` on a specific subdirectory.

A successful listing confirms the remote is reachable and authenticated. If the SFTP remote fails with a key-related error, double-check that the key file path is absolute (`/root/.ssh/id_ed25519`, not `~/.ssh/id_ed25519`) — rclone resolves tildes in config, but cron environments don't always have the same `$HOME` context, and an absolute path avoids the ambiguity entirely.

**A note on encryption:**  Proton Drive encrypts data at rest on their servers, but many other remotes — Backblaze B2, Hetzner Storage Box, rsync.net, or any S3-compatible provider — store your data unencrypted on their side. rclone's `crypt` backend wraps any remote in client-side encryption. You create a `crypt` remote that points to your storage remote, and rclone encrypts everything before it leaves your VPS. The remote host stores ciphertext only. If you're backing up to anything other than Proton Drive, consider adding a `crypt` layer. rclone's encryption documentation covers the setup — it adds one interactive step to `rclone config` and changes nothing about the push scripts above.

---

### Step 2: The backup scripts

My nightly backup runs in two stages. First, a script collects everything worth saving into a local `/backups` directory — database dumps, nginx configs, site files. Then a second script pushes that directory to the remote targets.

**The push script — backup-offsite.sh:**

```bash
#!/bin/bash
# backup-offsite.sh — push to cloud + home server, prune old copies

# Proton Drive (cloud — automated, off-site)
rclone copy /backups proton:linode/backups --transfers 1 --multi-thread-streams 1
rclone delete proton:linode/backups --min-age 30d

# Home server (local — fast restore, second copy)
rclone copy /backups homebackup:backups/linode/ --transfers 1 --multi-thread-streams 1
rclone delete homebackup:backups/linode/ --min-age 30d
```

The `--transfers 1 --multi-thread-streams 1` flags are deliberate. On a small VPS — 1 vCPU, limited RAM — rclone's default parallel transfers can peg the CPU and spike memory usage while competing with nginx, PHP-FPM, and MariaDB for resources. A single transfer thread moves data more slowly but keeps the VPS responsive. Nightly backups are scheduled for 5:30 AM — nobody is browsing the site, and a few extra minutes don't matter.

**Alternative: CPU quotas via systemd.**  If `--transfers 1` isn't enough control — rclone can still spike the CPU during individual transfers — `systemd-run` enforces a hard ceiling at the OS level regardless of what rclone does internally:

```bash
systemd-run --scope --user -p CPUQuota=25% rclone copy /backups proton:linode/backups
```

This caps rclone at 25% of a single CPU core. Adjust the percentage based on what else the VPS is doing at backup time. For a cron job that runs headless, drop the `--user` flag and run it as a system scope. The `--transfers 1` approach limits concurrency; the `CPUQuota` approach limits actual CPU time. They can be combined if needed.

The `--min-age 30d` flag on `rclone delete` keeps the last 30 days of backups on the remote. Older copies are pruned automatically. No manual cleanup, no filling up the remote with snapshots from six months ago.

To back up to the home server manually — after a major config change, before a dist-upgrade, whenever I want an extra copy right now — a separate script with no pruning:

```bash
#!/bin/bash
# backup-home.sh — manual snapshot to home server
rclone copy /backups homebackup:backups/linode/ --transfers 1 --multi-thread-streams 1
```

I run this manually as needed. It's fast over the LAN, pulls a fresh snapshot, and doesn't touch Proton Drive at all.

**What your backup-daily.sh should do:**  The push scripts above assume something already collected database dumps and config files into `/backups`. How you organize that directory determines how easy a restore is. A few principles that hold regardless of what your setup looks like:

* **One dump file per database.**  If you ever need to restore a single WordPress install, you don't want to grep through a monolithic `--all-databases` dump to find the right tables. Each site should already have its own database and dedicated MySQL user — the [Securing Nginx and PHP](/securing-nginx-php) guide covers why. If you inherited a shared-database setup, dump by table prefix instead of by database name. For WordPress specifically, `wp db export` produces a single-site dump without needing to know the database name or credentials — the [WP-CLI guide](/wp-cli-wordpress-vps-management) covers the database commands that matter.
* **Use `--single-transaction` on mysqldump.**  For InnoDB tables, this dumps a consistent snapshot without locking writes — your site keeps serving traffic during the backup window. If you're still on MyISAM, switch to InnoDB first, then back up.
* **Back up configs separately from content.**  Nginx snippets, crontabs, Let's Encrypt state, and database dumps go in one directory. Site uploads and themes go in another. When you need to restore a config change you made six months ago, you don't want to download your entire media library to find it.
* **Skip what's transient.**  Cache directories, session files, wp-cron lock files, stale staging sites, abandoned test directories — if it can be regenerated or wasn't meant to be permanent, don't back it up.

The script itself can be as simple as a `mysqldump` per database, a `cp -r` for configs, and an `rsync` for content — all pointed at a dated directory under `/backups`. A symlink at `/backups/latest` pointing to the most recent run gives the push scripts a predictable path. The details of what to collect and exclude depend on what you're running. The principles don't.

---

### Step 3: The cron schedule

Backups run as part of a layered nightly routine. The order matters — the abuse blacklist and blocklist update first (network and application security), then backups push to the remote, then certbot checks for expiring certificates:

```bash
# crontab — nightly security and maintenance

# 1. Network layer — crowd-sourced blacklist update (2 AM)
0 2 * * * /usr/local/bin/update-abuse-blacklist.sh > /dev/null 2>&1

# 2. Daily backup — configs, databases, home (4 AM)
0 4 * * * /usr/local/bin/backup-daily.sh >> /var/log/backup.log 2>&1

# 3. Weekly www backup — code, themes, plugins (5 AM Sundays)
0 5 * * 0 /usr/local/bin/backup-www-weekly.sh >> /var/log/backup.log 2>&1

# 4. Push to off-site remotes (5:30 AM)
30 5 * * * /usr/local/bin/backup-offsite.sh >> /var/log/backup.log 2>&1

# 5. SSL certificate renewal check (6:45 AM)
45 6 * * * certbot renew -a webroot --webroot-path /usr/share/nginx/html \
    --quiet --renew-hook "systemctl reload nginx"

# 6. Monthly Cloudflare IP update (3:30 AM, 1st of month)
30 3 1 * * /usr/local/bin/update-cloudflare-ips.sh
```

Backups run at 4 AM and 5 AM before the off-site push at 5:30 AM. The remote push finishes well before certbot runs at 6:45 AM. Spacing them out prevents resource contention — a database dump, an rclone transfer, and an SSL renewal all competing for the same single vCPU at the same time would slow everything down. This schedule keeps each job in its own lane.

<!-- pagebreak -->

### Where to send your backups

I use Proton Drive and a home server because I already have both. They're not the only options, and they're not the best options for everyone. What matters is redundancy — two targets, different failure modes, at least one automated so it happens even when you forget.

:::cardgrid
:::card
**[Home server over Tailscale](https://tailscale.com/) (SFTP)**
Fast restores over the LAN, no third-party dependency, no recurring cost beyond the hardware you already own. Downside: your basement is not a data center — power outage, hardware failure, or ISP downtime means the backup target is unreachable. rclone's SFTP backend uses your existing SSH key; no additional authentication setup needed.
:::
:::card
**[Proton Drive](https://proton.me/drive)**
End-to-end encrypted, off-site, automated. If you already pay for Proton, the storage is included. rclone's Proton Drive backend handles OAuth and two-factor authentication natively. Downside: restore speed is gated by your VPS bandwidth to Proton's servers. For a few hundred megabytes of database dumps and config files, it's fine. For pulling down a full site restore, it's slower than a local target.
:::
:::card
**[rsync.net]("https://rsync.net/)**
A dedicated backup storage provider — you get an empty filesystem accessible over SSH. No APIs, no web dashboards, just SFTP or rsync. They offer a reduced rate for BorgBackup users. Good option if you want a hands-off remote target that behaves like a Linux filesystem without managing a second server yourself. Pricing starts around $12/month for 100 GB.
:::
:::card
**[Hetzner Storage Box](https://www.hetzner.com/storage/storage-box)**
Cheap, predictable pricing — 1 TB for around €4/month. Accessible over SFTP, rsync, Samba, or WebDAV. rclone supports it as an SFTP or WebDAV remote. Good fit if you already use Hetzner for anything or want the cheapest-per-terabyte option that isn't a consumer cloud drive.
:::
:::card
**[Backblaze B2](https://www.backblaze.com/cloud-storage)**
S3-compatible object storage — rclone's B2 backend is mature and well-documented. Pricing is usage-based: roughly $6/TB/month for storage plus download charges. Restores are more expensive than storage, but for backups you rarely pull from, the math works out. Good option if you already use B2 for anything else or want an S3-compatible target without AWS pricing.
:::
:::card
**[BuyVM Block Storage Slabs](https://buyvm.net/block-storage-slabs/)**
If you already run a VPS with BuyVM, their block storage slabs are cheap attached storage — 256 GB for $1.25/month, 1 TB for $5/month. Accessible as a mounted volume, not a remote. You'd still need rclone or rsync to push backups to it, but it's an inexpensive second-location target if you have a second BuyVM instance or want storage attached to the same VPS for staging before an off-site push.
:::
:::card
**Linode Backup Service (provider-native)**

Prorated hourly billing, scaled to your compute instance — $2/month for a 1 GB Nanode, $3/month for 2–4 GB shared CPU plans, $5/month and up for larger instances. Four backup slots: one manual snapshot and three auto-rotating slots. No file-level restore — restores are a full instance overwrite, which means a single compromised site can't be surgically repaired from the backup without taking every other site on the server down with it. The backup process does not pause database writes, so there's no quiescence guarantee — your MariaDB backup may be crash-consistent but not transactionally clean. Vultr, DigitalOcean, and other providers offer similar snapshot-based services with the same trade-offs.
:::
:::

None of these are an endorsement. They're options with different trade-offs. The rule I follow: one target should be automatic (cron runs it whether I remember or not), and one target should be independent (a different provider, a different failure mode). Cloud services are convenient. They should not be your only backup. If you're relying entirely on a cloud storage provider to keep your data safe, you're one terms-of-service change, billing snafu, or service shutdown away from losing access. Push to the cloud, pull to local when you can, and sleep better.

Provider-native backups — Linode's Backup Service, DigitalOcean's Snapshots, Vultr's Automatic Backups — are the simplest option because they require zero configuration. Everything on the instance gets backed up, no rclone setup, no cron jobs, no remote to configure. The trade-off is granularity: you can't restore a single database without restoring the entire instance. If one WordPress site is compromised, you can't pull just that site's files from a snapshot — you overwrite everything. For disaster recovery — the entire VPS is gone and you need it back — they're the fastest path to a working server. For day-to-day file-level recovery — a corrupted plugin, an accidental `DROP TABLE`, a config edit you regret — rclone to a remote target gives you the granularity that provider snapshots don't. I use both. The Linode backup is the last-resort nuclear option. The rclone backups are what I actually reach for.

---

### A note on what to back up

Not everything on your server needs to be backed up. The nginx binary, PHP-FPM packages, and system libraries can be reinstalled from the package manager. What can't be reinstalled:

* **Database dumps** — `mysqldump` per database, or `wp db export` per WordPress site. If you run WordPress, the database is the site. Everything else is replaceable.
* **Site content** — `/wp-content/uploads/` for WordPress media. `/bl-content/` for Bludit pages, users, and plugin workspace data. Exclude cache directories and anything transient.
* **Themes and plugins you've customized** — `/wp-content/themes/` if you've built a child theme or edited templates. `/bl-themes/` and `/bl-plugins/` if you've written your own. A core theme from a repository can be reinstalled. The customizations you spent a weekend on can't.
* **Nginx configuration** — `/etc/nginx/sites-enabled/`, `/etc/nginx/snippets/`, `/etc/nginx/nginx.conf`. These represent hours of tuning. Back them up.
* **SSL certificates** — `/etc/letsencrypt/` or the renewal configuration. Certbot can reissue certs, but having the live directory backed up saves time during a restore.
* **cron jobs** — `crontab -l > /backups/crontab.txt`. You won't remember every job you scheduled at 3 AM six months ago.

The general rule: back up anything you customized. Core CMS files, default themes, and unmodified plugins can be reinstalled from their source. Your child theme's `functions.php`, your hand-tuned nginx snippets, your cron schedule — none of that exists anywhere else. If you touched it, back it up.

What you exclude is as important as what you include. Backing up `/var/log/` or `/tmp/` wastes bandwidth and storage. Backing up the full `/var/www/` including stale staging sites, test directories, and abandoned projects fills your remote with junk. Be specific. Your backup script should enumerate what it collects, not blindly copy everything.

---

### A simpler alternative: rsync for SSH-accessible targets

If your backup target runs an SSH server — a home server, rsync.net, Hetzner Storage Box — you can skip rclone entirely and use rsync. The advantage is delta transfers: rsync sends only the parts of files that changed, not the whole file. For a 500 MB database dump that changed by a few kilobytes, rsync transfers kilobytes. rclone transfers the whole 500 MB. Over a fast LAN, the difference is academic. Over a residential uplink, it's the difference between seconds and minutes.

The trade-off: rsync needs a filesystem at the destination. It won't work with Proton Drive, Backblaze B2, or any object-storage API. But for a home server or a dedicated backup host, it's one command once SSH keys are set up:

```bash
rsync -avz --delete -e "ssh -p 22 -i ~/.ssh/id_ed25519" \
    /backups/ \
    username@home-server:/backups/linode/
```

`-a` preserves permissions and timestamps. `-v` is verbose — drop it once you trust the job. `-z` compresses data in transit; useful over the internet, unnecessary on a LAN. `--delete` removes files at the destination that no longer exist at the source — keeping your remote mirror clean rather than accumulating stale snapshots forever.

If you have the option, pull from the home server rather than pushing from the VPS — rsync's checksum comparison runs on the initiating machine, and your home server's CPU is almost certainly faster than a shared vCPU on a budget VPS. The home server does the work; the VPS just serves files over SSH.

You lose rclone's built-in age-based pruning with this approach — no `--min-age 30d` equivalent in a single rsync command. If you're pushing a dated backup directory from the staging approach earlier in this article, that's fine: each directory is self-contained, and you can prune old ones with a separate cron job or a `find` command on the destination. If you're syncing a live directory directly — no staging, no dated folders — the remote becomes a mirror of whatever exists right now. That's simpler but removes the ability to recover last Tuesday's database separately from today's. Choose based on whether you need point-in-time recovery or just a current copy off-site.
