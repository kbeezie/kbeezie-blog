---
title: "Serving WebP Without a WordPress Plugin: nginx + CLI"
date: "2026-05-20 00:14:41"
summary: "Convert images to WebP on disk with cwebp, let nginx serve the right format based on the browser's Accept header, and leave WordPress completely out of it. No plugins, no exec(), no database changes."
category: "nginx"
tags: [nginx,performance,cli]
audit:
    summary: "This guide documents a production WebP deployment using nginx content negotiation and CLI-based conversion — no WordPress plugin involvement."
    lastAudit: "May 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "PHP-FPM"
      value: "8.5.12"
    compatibility: "The nginx `map $http_accept` pattern and `try_files` fallback chain work on any nginx version that supports the `map` directive (1.0+). The `cwebp` encoder is available in all major package managers. For sites behind Cloudflare, the `Vary: Accept` header ensures correct cache partitioning — without it, a non-WebP browser can receive a cached WebP response."
---

Images make up the bulk of a web page's payload. A photo-heavy WordPress site can push several megabytes of JPGs and PNGs before the browser renders a single paragraph of text. WebP cuts that by 40–75% at the same visual quality — the difference between a page that loads in three seconds and one that loads in one.

WordPress plugin authors know this, and there are dozens of WebP conversion plugins available. The problem is how most of them work: they either require `exec()` in PHP (a security hole on a properly locked-down server), upload your images to a third-party API for conversion (a privacy concern and a dependency you don't control), or rewrite image URLs in the database and leave fallback gaps for browsers that still don't support WebP — Safari on older iOS, RSS readers, some crawlers.

The alternative: leave WordPress completely alone. Convert images to `.webp` siblings on disk with a command-line tool. Let nginx serve the WebP version when the browser says it can handle it, with the original JPG as automatic fallback. No database changes. No plugin overhead. No `exec()`. WordPress keeps storing and referencing `.jpg` exactly as it always has — nginx does the content negotiation at the edge.

---

### Step 1: Install cwebp

```bash
apt update && apt install webp
```

The `webp` package on Debian/Ubuntu includes `cwebp` (the encoder) and `dwebp` (the decoder). All you need.

---

### Step 2: Convert existing images

A script that walks every `wp-content/uploads/` directory, creates a `.webp` sibling for each JPG or PNG, and discards it if the WebP ends up larger than the original — which happens occasionally with already-compressed images.

```bash
cd /home/user/www

for site in site1.com site2.com site3.com site4.com; do
    echo "=== $site ==="
    uploads="/home/user/www/$site/public_html/wp-content/uploads"
    cd "$uploads" || continue
    find . -type f \( -name "*.jpg" -o -name "*.jpeg" -o -name "*.png" \) | while read img; do
        webp="${img}.webp"
        if [ ! -f "$webp" ]; then
            cwebp -q 82 "$img" -o "$webp" 2>/dev/null
            if [ -f "$webp" ] && [ "$(stat -c%s "$webp")" -ge "$(stat -c%s "$img")" ]; then
                rm "$webp"
            fi
        fi
    done
done
```

The `-q 82` parameter balances quality and compression. Go higher (85–90) for less loss, lower (75–80) for more aggressive savings. The size guard at the end prevents storing a WebP that's actually heavier — `cwebp` won't always win, and there's no point serving a "smaller" format that isn't.

This runs once. It'll peg a CPU core for a few minutes depending on how many images you have, then it's done.

---

### Step 3: nginx content negotiation

Two additions to nginx.

First, a `map` block in `nginx.conf` — inside the `http {}` block, before the `include sites-enabled/*;` line:

```nginx
# WebP content negotiation
map $http_accept $webp_suffix {
    default    "";
    "~*image/webp" ".webp";
}
```

This creates a variable `$webp_suffix` that equals `.webp` when the browser's `Accept` header includes `image/webp`, and is empty otherwise. It's evaluated once per request, in C, at the nginx level — zero PHP involvement.

Second, split your image location block. Before, you probably have something like:

```nginx
location ~* \.(png|jpg|jpeg|gif|ico|webp|woff2|woff|ttf)$ {
    try_files $uri @404static;
    expires max;
    add_header Cache-Control "public, no-transform, immutable";
    aio threads;
}
```

Replace it with two blocks:

```nginx
# Images with optional WebP sibling
location ~* \.(png|jpg|jpeg)$ {
    try_files $uri$webp_suffix $uri @404static;
    expires max;
    add_header Vary Accept;
    add_header Cache-Control "public, no-transform, immutable";
    aio threads;
}

# Already-compressed images / fonts — no WebP negotiation
location ~* \.(gif|ico|webp|woff2|woff|ttf)$ {
    try_files $uri @404static;
    expires max;
    add_header Cache-Control "public, no-transform, immutable";
    aio threads;
}
```

`try_files $uri$webp_suffix $uri` does the heavy lifting:

* If the browser sent `Accept: image/webp`, nginx tries `photo.jpg.webp` first
* If that file doesn't exist (or the browser doesn't support WebP), nginx falls back to `photo.jpg`

The `Vary: Accept` header is critical and easy to overlook. It tells Cloudflare — and any intermediate cache — that the same URL can return different content depending on the `Accept` header. Without it, a browser that doesn't support WebP could receive a cached WebP response and fail to render the image entirely. The first visitor's `Accept` header would poison the cache for everyone else.

<!-- pagebreak -->

### Step 4: CDN subdomain (if used)

If you serve static assets from a separate CDN subdomain with its own nginx server block, apply the same split there. The CDN block has its own image location stanza — it needs `try_files $uri$webp_suffix $uri` just like the main domain. Otherwise images served through the CDN domain won't get WebP negotiation, and half your traffic misses the optimization.

---

### Step 5: Future uploads

This setup handles everything already on disk. For new uploads, the conversion needs to happen at upload time so the `.webp` sibling exists when nginx looks for it. WordPress core does not do this automatically — you'll need one of the following:

**Modern Image Formats plugin (free, by the WordPress Performance Team):**  This is the canonical plugin that was originally proposed for WordPress 6.1 core before being moved to a plugin. It generates `.webp` and `.avif` versions of every JPEG and PNG you upload, using the same sub-size naming convention as standard thumbnails (`image.jpg` → `image-150x150.jpg` alongside `image-150x150.webp`). The nginx `try_files` pattern handles these identically. Install from the plugin directory — no configuration needed beyond activation.

**Avada theme users:**  Avada → Options → Performance → Image Optimization. Enable "Convert new images to WebP." Optionally disable "Keep original" to avoid storing both versions — though keeping the original is safer if you ever need to regenerate thumbnails or switch themes.

**Other themes and page builders:**  Many premium themes include built-in WebP conversion in their performance or image settings. Check your theme's documentation before reaching for a third-party plugin. The nginx setup described here works regardless of how the `.webp` files were created — all it cares about is that a sibling file with a `.webp` extension exists on disk.

**Manual approach (no plugin):**  If you prefer to avoid another plugin, run the conversion script from Step 2 on a cron schedule — weekly or monthly — to catch new uploads. This adds a small recurring CPU cost but keeps your plugin count at zero. The script is idempotent; it skips images that already have a `.webp` sibling, so each run only processes what's new.

---

### Step 6: Orphaned WebP cleanup (optional)

When you delete a JPG from the media library, WordPress removes the original and its thumbnails — but it doesn't know about the `.webp` siblings you created in Step 2. They sit on disk, orphaned and harmless. If that bothers you, run this periodically:

```bash
find /home/user/www -name "*.webp" | while read webp; do
    original="${webp%.webp}"
    if [ ! -f "$original" ]; then
        echo "Orphan: $webp"
        # rm "$webp"  # Uncomment when ready
    fi
done
```

Orphaned WebP files are small — typically 10–100 KB each — and cause no performance impact. This is hygiene, not urgency. Run it monthly or whenever you remember.

---

### What this doesn't handle

**Non-browser clients** — RSS readers, some crawlers, email clients — may not advertise WebP support in their `Accept` header, or may omit the header entirely. nginx falls back to the original JPEG when the `Accept` header doesn't contain `image/webp`, so nothing breaks — those clients simply receive the larger file.

**Cloudflare's cache partitioning:**  The `Vary: Accept` header is critical here. Without it, Cloudflare may cache a single variant of each image and serve it to all visitors regardless of their `Accept` header. With it, Cloudflare maintains separate cache entries for WebP-capable and non-WebP requests. If you're seeing inconsistent results after deploying — some visitors getting WebP when they shouldn't, or vice versa — verify that `Vary: Accept` is present in the response headers of your image requests.

:::cardgrid
:::card
**Image payload** 

Full JPG/PNG size → 40–75% smaller for browsers that support WebP
:::
:::card
**WordPress database**

Untouched — URLs still reference `.jpg`. No search-replace needed, ever.
:::
:::card
**Plugins**

Zero added. No updater, no license key, no compatibility headaches with the next WP release.
:::
:::card
**Server CPU**

One-time batch during initial conversion, then zero ongoing cost.
:::
:::card
**Browser fallback**

Automatic — non-WebP browsers receive the original JPEG with no idea anything was different.
:::
:::card
**Cloudflare caching**

Two cache variants keyed on `Accept` via `Vary`. No cache poisoning between WebP and non-WebP visitors.
:::
:::

No plugin dependency. No PHP configuration changes. No database search-replace. WordPress stores and references `.jpg` exactly as it always has. nginx does the content negotiation at the edge. Browsers that don't support WebP — older Safari, RSS readers, some crawlers — receive the original JPEG with no idea anything was different.
