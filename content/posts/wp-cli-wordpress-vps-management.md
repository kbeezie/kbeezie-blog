---
title: "Managing WordPress with WP-CLI on a VPS"
date: "2026-05-25 02:30:00"
summary: "The WordPress admin dashboard works, but on a VPS you have a faster option. Plugin updates in under a second, search-replace across 50,000 rows without timing out, and everything scriptable — the wp-cli commands that actually matter for managing WordPress on your own server."
category: "cms-guides"
tags: [wordpress,php-fpm,cli]
audit:
    summary: "All commands in this guide were tested against WordPress 7.0 using the latest upstream WP-CLI release. WP-CLI is a single PHP archive with no external dependencies — it works on any PHP 7.4+ environment, which is the floor for both WordPress 7.0 and all supported Debian/Ubuntu releases."
    lastAudit: "May 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Wordpress"
      value: "7.0"
    - label: "PHP-FPM"
      value: "8.5.12"
    updates:
    - date: "2026-05-29"
      text: "Added `wp db export` and `wp db import` to Step 4 — per-site database dumps without knowing database credentials. Cross-linked to the automated off-site backups guide for the full strategy on where to send exports and how to prune them."
    - date: "2026-05-21"
      text: "Initial publication. Covers wp-cli installation, core/plugin/theme management, database optimization, search-replace, cron visibility, user administration, and maintenance mode — the subset of wp-cli commands most relevant to VPS-based WordPress management."
---

The WordPress admin dashboard works fine — especially on a properly tuned VPS. But "fine" has overhead. Every plugin install, every core update, every search-replace fires up a PHP-FPM worker, routes through Nginx, and renders an admin page you have to click through. Even when it's fast, it's heavier than it needs to be.

WP-CLI runs directly on the server, without PHP-FPM, without Nginx, without a browser. A plugin update that takes a few seconds and a page reload in the admin finishes in under a second at the terminal — and uses a fraction of the memory. A search-replace across 50,000 post rows runs at the database level with no PHP timeout risk. And if you manage more than one WordPress site, the real payoff is scripting: update every plugin across every site with a single command. Schedule database maintenance across all of them from one cron file. Deploy a new site from a one-liner.

This isn't a comprehensive reference (the [WP-CLI Handbook](https://developer.wordpress.org/cli/commands/) already exists). It's the subset of commands that actually matter when you're managing WordPress on your own server.

---

### Step 1: Install WP-CLI

WP-CLI is a single PHP archive — no package dependencies, no extensions to enable. Download it, make it executable, and verify:

```bash
cd /tmp
curl -O https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar
sudo mv wp-cli.phar /usr/local/bin/wp
sudo chmod +x /usr/local/bin/wp

# Verify
wp --info
```

On Debian/Ubuntu, it's also available via `apt install wp-cli`, but the package manager version often lags months behind the upstream release. The direct download is the recommended approach and takes 30 seconds.

---

### Step 2: Install WordPress from the command line

Instead of downloading a zip, unpacking it, and running the five-minute installer in a browser, do it in four commands:

```bash
# Download core
wp core download --path=/var/www/mysite.com/public_html --locale=en_US

# Create wp-config.php
wp config create \
    --dbname=mysite_db \
    --dbuser=mysite_user \
    --dbpass=generate-a-strong-password-here \
    --dbhost=localhost \
    --path=/var/www/mysite.com/public_html

# Set salts (auto-generated from the WordPress API)
wp config shuffle-salts --path=/var/www/mysite.com/public_html

# Install
wp core install \
    --url=https://mysite.com \
    --title="My Site" \
    --admin_user=yourname \
    --admin_email=you@example.com \
    --admin_password=$(wp pwgen 24 1) \
    --path=/var/www/mysite.com/public_html
```

The last command prints your generated admin password — copy it somewhere safe. `wp pwgen` creates a 24-character random string that beats anything you'd type manually.

A few extra `wp config` flags worth knowing:

```bash
# Disable the built-in cron (use system cron instead)
wp config set DISABLE_WP_CRON true --raw --path=/var/www/mysite.com/public_html

# Set memory limits
wp config set WP_MEMORY_LIMIT 256M --path=/var/www/mysite.com/public_html
wp config set WP_MAX_MEMORY_LIMIT 256M --path=/var/www/mysite.com/public_html

# Disable the plugin/theme file editor (defense in depth)
wp config set DISALLOW_FILE_EDIT true --raw --path=/var/www/mysite.com/public_html

# Force SSL for the admin area
wp config set FORCE_SSL_ADMIN true --raw --path=/var/www/mysite.com/public_html
```

Once WordPress is installed, you'll still need to configure your webserver to serve it — virtual host, document root, PHP handler, and any security or caching rules specific to your stack. If you're on Nginx, the [WordPress on Nginx installation guide](/installing-wordpress-on-nginx/) covers the full production configuration.

The whole process — from blank directory to working WordPress install — takes under a minute.

---

### Step 3: Plugin and theme management

The admin dashboard makes you search, click Install, wait, click Activate, wait, and repeat for every plugin. WP-CLI collapses that into single commands:

```bash
# Search for a plugin
wp plugin search "webp" --path=/var/www/mysite.com/public_html

# Install and activate in one step
wp plugin install modern-image-formats --activate --path=/var/www/mysite.com/public_html

# Install multiple plugins at once
wp plugin install wordfence yoast-seo wp-super-cache --activate --path=/var/www/mysite.com/public_html

# Deactivate without deleting (troubleshooting)
wp plugin deactivate wp-optimize --path=/var/www/mysite.com/public_html

# Delete a plugin entirely
wp plugin delete wp-optimize --path=/var/www/mysite.com/public_html

# Update everything
wp plugin update --all --path=/var/www/mysite.com/public_html
wp theme update --all --path=/var/www/mysite.com/public_html
```

Not every plugin earns its keep. Some optimization and caching plugins run filesystem scans on every page load — and on a VPS where nginx and Cloudflare already handle those jobs, the plugin adds overhead without adding value. The article on [when WordPress plugins hurt more than they help](/wordpress-plugins-on-a-vps-when-they-hurt-more-than-they-help/) covers how to audit what you install and what the server layer already handles for free.

Themes work identically — replace `plugin` with `theme` in any of the above:

```bash
wp theme install generatepress --activate --path=/var/www/mysite.com/public_html
wp theme list --path=/var/www/mysite.com/public_html
```

`wp theme list` and `wp plugin list` print a table of everything installed with version numbers and status — faster than scrolling through the admin screens, especially on a site with 20+ plugins.

---

### Step 4: Database maintenance

WordPress accumulates post revisions, trashed posts, spam comments, expired transients, and orphaned metadata. Cleaning these on a schedule keeps the database lean:

```bash
# Full optimization — rebuilds tables and reclaims disk space
wp db optimize --path=/var/www/mysite.com/public_html

# Repair (for when things go wrong)
wp db repair --path=/var/www/mysite.com/public_html

# Check for issues without making changes
wp db check --path=/var/www/mysite.com/public_html
```

Schedule it weekly via cron:

```bash
# /etc/cron.d/wordpress-db — weekly at 4 AM Sunday
0 4 * * 0 www-data wp db optimize --path=/var/www/mysite.com/public_html
```

The `--path` flag is mandatory when running wp-cli from cron — there's no current working directory context, so wp-cli can't auto-detect the WordPress install location.

**Exporting and importing databases:**

```bash
# Export a single site's database to a dated file
wp db export /backups/$(date +%Y-%m-%d)_mysite.sql \
    --path=/var/www/mysite.com/public_html

# Import a database from a file
wp db import /backups/2026-05-29_mysite.sql \
    --path=/var/www/mysite.com/public_html
```

`wp db export` produces a single-file SQL dump of just that WordPress install's tables — no need to know the database name or credentials, no risk of accidentally dumping other sites' tables from a shared database. The export is a standard MySQL dump, compatible with `mysqldump`-based workflows and restorable with `wp db import` or directly through MySQL if wp-cli isn't available during a restore. The [automated backups guide](/automated-off-site-backups-rclone/) covers the full strategy — where to send exports, how to prune old copies, and the principle of one dump file per database.

If you're coming from shared hosting, you may be used to a plugin handling database cleanup. On a VPS, a weekly wp-cli cron job replaces that entirely — no plugin overhead, no `init` hook firing on every page load just to check if a cleanup is due.

<!-- pagebreak -->

### Step 5: Search and replace (the migration command)

Moving a site to a new domain, switching from HTTP to HTTPS, or cleaning up leftover staging URLs all require search-replace across the entire database. Doing this through a plugin or the admin GUI on a large site will time out. WP-CLI handles it at the database level with no PHP memory constraints:

```bash
# Dry run first — shows what would change without touching anything
wp search-replace 'http://oldsite.com' 'https://newsite.com' \
    --dry-run --path=/var/www/mysite.com/public_html

# The real thing — skip the dry-run flag
wp search-replace 'http://oldsite.com' 'https://newsite.com' \
    --path=/var/www/mysite.com/public_html
```

A critical detail: this command handles serialized data correctly. A naive MySQL `UPDATE ... REPLACE` will corrupt serialized arrays and objects by changing string lengths without updating the serialization metadata. WP-CLI's search-replace deserializes, replaces, and re-serializes — safe for post content, widget data, theme options, and anything else WordPress stores in serialized format.

For HTTPS migrations specifically, add the `--skip-columns=guid` flag — the GUID field is a permanent identifier, not a URL, and shouldn't change even when the domain does:

```bash
wp search-replace 'http://oldsite.com' 'https://newsite.com' \
    --skip-columns=guid --path=/var/www/mysite.com/public_html
```

---

### Step 6: Cron management

If you've disabled WordPress's built-in cron (`DISABLE_WP_CRON`), you're running scheduled tasks through a system cron job that hits `wp-cron.php`. WP-CLI gives you visibility into what's scheduled and the ability to run specific tasks on demand:

```bash
# See all scheduled cron events
wp cron event list --path=/var/www/mysite.com/public_html

# Run a specific event immediately
wp cron event run wp_privacy_delete_old_export_files --path=/var/www/mysite.com/public_html

# Run all due events
wp cron event run --due-now --path=/var/www/mysite.com/public_html
```

The system cron approach is covered in detail in the [WordPress on Nginx guide](/installing-wordpress-on-nginx/) — the short version is that a 10-minute curl to `wp-cron.php` replaces the default per-page-load cron, and wp-cli gives you manual control when you need it.

---

### Step 7: Core, plugin, and theme updates

Updating everything from the CLI takes seconds and can be scripted across multiple sites:

```bash
# Update WordPress core
wp core update --path=/var/www/mysite.com/public_html

# Update the database after a core version bump
wp core update-db --path=/var/www/mysite.com/public_html

# Update all plugins and themes
wp plugin update --all --path=/var/www/mysite.com/public_html
wp theme update --all --path=/var/www/mysite.com/public_html

# Check what needs updating without doing anything
wp core check-update --path=/var/www/mysite.com/public_html
wp plugin list --update=available --path=/var/www/mysite.com/public_html
wp theme list --update=available --path=/var/www/mysite.com/public_html
```

For multisite setups or servers with multiple WordPress installs, a single script can loop through every site directory and update everything:

```bash
for site in /var/www/*/public_html; do
    echo "=== $site ==="
    wp core update --path="$site"
    wp plugin update --all --path="$site"
    wp theme update --all --path="$site"
done
```

---

### Step 8: User management

Resetting a lost password, creating an admin account for a developer, or removing a compromised user — all faster from the CLI than the admin:

```bash
# Create a new administrator
wp user create devname dev@example.com --role=administrator --path=/var/www/mysite.com/public_html

# Reset a password
wp user update username --user_pass=new-password-here --path=/var/www/mysite.com/public_html

# List all users
wp user list --path=/var/www/mysite.com/public_html

# Delete a user and reassign their content
wp user delete olduser --reassign=otheruser --path=/var/www/mysite.com/public_html
```

---

### Step 9: Maintenance mode and scaffolding

Before running bulk operations, put the site in maintenance mode so visitors see a friendly message instead of a broken page during updates:

```bash
# Enable maintenance mode
wp maintenance-mode activate --path=/var/www/mysite.com/public_html

# Run your updates...

# Disable maintenance mode
wp maintenance-mode deactivate --path=/var/www/mysite.com/public_html
```

For developers, `wp scaffold` generates boilerplate for plugins, child themes, and post types — but that's beyond the scope of day-to-day VPS management.

---

### Quick reference

:::cardgrid
:::card
**Install core**

`wp core download --path=…`
:::
:::card
**Create config**

`wp config create --dbname=… --dbuser=… --dbpass=…`
:::
:::card
**Install WP**

`wp core install --url=… --title=… --admin_user=…`
:::
:::card
**Install + activate plugin**

`wp plugin install name --activate`
:::
:::card
**Update everything**

`wp plugin update --all && wp theme update --all && wp core update`
:::
:::card
**Optimize DB**

`wp db optimize`
:::
:::card
**Search-replace**

`wp search-replace 'old' 'new' --dry-run` (remove `--dry-run` when ready)
:::
:::card
**List cron events**

`wp cron event list`
:::
:::card
**Reset password**

`wp user update username --user_pass=…`
:::
:::card
**Maintenance mode**

`wp maintenance-mode activate` / `deactivate`
:::
:::
