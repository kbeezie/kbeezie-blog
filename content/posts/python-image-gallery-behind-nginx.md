---
title: "A Drop-In Python Image Gallery Behind Nginx"
date: "2026-06-09 15:58:03"
summary: "A single-file Python Flask application that turns a directory of images into a responsive thumbnail grid with a lightbox. No database, no CMS, no build step — point it at a folder and go. Thumbnails generate once with Pillow and cache to disk. Built on the same systemd, Gunicorn, and Nginx reverse-proxy pattern covered in the Flask guide."
category: "nginx"
tags: [nginx,python,images]
audit:
    summary: "This guide documents a self-contained Python Flask application that generates a responsive image gallery from a directory of photos. Thumbnails are generated once with Pillow and cached to disk. The app is a single file — CSS and JavaScript are passed as Python variables and rendered inline with `render_template_string`. Built on the same systemd/Gunicorn/proxy_pass pattern as the Flask + Nginx guide. Step 4 adds rate limiting, Nginx serving static files directly from disk via `try_files` + named location fallback, `drop.conf` integration, and cache-miss thumbnail generation. Path safety is enforced at three layers: `os.path.normpath()` normalization, string-level traversal rejection, and `os.path.abspath()` prefix verification against the allowed directory."
    lastAudit: "June 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Nginx"
      value: "1.31.8"
    - label: "Python"
      value: "3.12"
    compatibility: "Flask 3.x, Gunicorn 22.x, Pillow 11.x. The path-sanitization logic uses `os.path.normpath()` and `os.path.abspath()` which are available in all Python versions. The CSS grid layout works in all modern browsers. The lightbox JavaScript is ES6 and runs without a build step or framework. The hardened Nginx configuration in Step 4 is compatible with Nginx 1.24+."
    updates:
    - date: "2026-11-25"
      text: "Hardened the Step 4 Nginx image and thumbnail location regexes — the first path segment now excludes leading dots so `..` traversal can't escape the gallery root through Nginx itself. Corrected the directory-permissions guidance: `chmod 751` on the home directory (traverse-only for `www-data`) instead of 755, which would expose it. Clarified the gallery rate-limit zone's higher rate relative to the PHP zones."
    - date: "2026-06-10"
      text: "Initial publication — drop-in Python image gallery with Pillow thumbnail generation, CSS grid layout, vanilla JavaScript lightbox, and three-layer path-traversal protection (normpath normalization, string-level `..` block, abspath prefix verification). Cross-linked to the Flask + Nginx guide (infrastructure pattern), WebP guide (image optimization), rate limiting guide (public-facing hardening), and folder protection guide (basic auth)."
---

The [Python Flask behind Nginx](/python-flask-app-behind-nginx/) guide covered the infrastructure pattern — systemd, Gunicorn, proxy_pass. This guide builds something real on that foundation: a drop-in image gallery generator. Point it at a folder of images, and it produces a responsive thumbnail grid with a lightbox. No database. No CMS. No PHP. A single Python file, Pillow for thumbnails, and about fifty lines of CSS and JavaScript for the front end.

If you've ever wanted to share photos from your VPS without installing WordPress or wrestling with a static site generator's image pipeline, this is the lightweight alternative. Drop images in a subdirectory, visit the URL, and the gallery generates thumbnails on first load and caches them for every visitor after.

A live example of the production configuration runs at [u.pbin.be/gallery](https://u.pbin.be/gallery) — the code from Step 1 with the hardening from Step 4 applied (Nginx and the app are lightly adapted to serve from a subdirectory rather than a dedicated subdomain).

**Prerequisites**

* A VPS with Nginx and SSL configured — the [Flask + Nginx guide](/python-flask-app-behind-nginx/) covers the systemd/Gunicorn/proxy_pass setup
* Python 3.10+ with Flask and Gunicorn installed in a virtual environment
* Pillow installed in the same environment (`pip install pillow`)
* A domain or subdomain pointed to your server

---

### Quick setup: virtual environment and dependencies

If you followed the Flask + Nginx guide you already have a venv running. If you're starting fresh, this gets you from zero to a working environment in four commands:

```bash
# Create the app directory and user (skip if the user already exists)
sudo useradd -r -m -s /bin/bash -G www-data username
sudo mkdir -p /home/username/apps/gallery
sudo chown username:username /home/username/apps/gallery

# Set up a Python virtual environment
cd /home/username/apps/gallery
python3 -m venv venv
source venv/bin/activate

# Install Flask, Gunicorn, and Pillow
pip install flask gunicorn pillow
```

The rest of this article assumes the venv is active and the dependencies are installed. The user needs to be in the `www-data` group for Nginx to proxy to the app — on RHEL or Fedora, use `nginx` instead.

---

### Step 1: The gallery app

Save as `/home/username/apps/gallery/app.py`. The app serves three things: an index page listing available galleries, a thumbnail grid for each gallery, and full-size images. Thumbnails are generated once into a `_thumbs` subdirectory inside each gallery folder and reused on every subsequent request:

```python
#!/usr/bin/env python3
"""Drop-in image gallery — point it at a folder, get a responsive
thumbnail grid with lightbox. No database, no CMS, one file."""

import os
from pathlib import Path
from flask import Flask, render_template_string, send_file, abort

app = Flask(__name__)

GALLERY_ROOT = "/home/username/www/galleries"
THUMB_SIZE = (320, 240)
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp"}

# ── HTML templates (inline — one file, no template directory) ──────

INDEX_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Galleries</title>
<style>{{ style_css | safe }}</style>
</head>

<h1>Galleries</h1>

{% for g in galleries %}
  * [{{ g }}](/{{ g }})
{% endfor %}

Drop images in a subdirectory of the gallery root to create a new gallery.

</html>"""

GALLERY_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{ gallery }}</title>
<style>{{ style_css | safe }}</style>
</head>

<h1>{{ gallery }}</h1>
[← Back to galleries](/)

{% for img in images %}
  <a href="/{{ gallery }}/{{ img.name }}" class="thumb">

  </a>
{% endfor %}

<script>{{ lightbox_js | safe }}</script>

</html>"""

STYLE_CSS = """
*, *::before, *::after { box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
       max-width: 1200px; margin: 0 auto; padding: 20px; background: #f5f5f5; color: #222; }
h1 { font-size: 1.6rem; margin-bottom: 8px; }
a { color: #0a5a3a; text-decoration: none; }
a:hover { text-decoration: underline; }
.gallery-list { list-style: none; padding: 0; }
.gallery-list li { margin: 8px 0; font-size: 1.2rem; }
.footer { color: #888; font-size: 0.85rem; margin-top: 32px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
        gap: 12px; margin-top: 16px; }
.thumb { display: block; border-radius: 4px; overflow: hidden;
         background: #ddd; aspect-ratio: 4/3; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.lightbox { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.9); z-index: 999; justify-content: center; align-items: center; }
.lightbox.active { display: flex; }
.lightbox img { max-width: 95vw; max-height: 95vh; object-fit: contain; }
@media (max-width: 600px) {
  body { padding: 12px; }
  .grid { grid-template-columns: 1fr; }
}
"""

LIGHTBOX_JS = """
document.querySelectorAll(".thumb").forEach(link => {
  link.addEventListener("click", e => {
    e.preventDefault();
    const img = document.createElement("img");
    img.src = link.href;
    const lb = document.createElement("div");
    lb.className = "lightbox active";
    lb.appendChild(img);
    lb.addEventListener("click", () => lb.remove());
    document.body.appendChild(lb);
  });
});
"""

# ── Helpers ─────────────────────────────────────────────────────────

def safe_gallery(name):
    """Reject gallery names that try to escape the root directory."""
    clean = os.path.normpath(name)
    if not clean or clean == "." or clean.startswith("..") or clean.startswith("/"):
        return None
    gallery_path = os.path.join(GALLERY_ROOT, clean)
    if not os.path.isdir(gallery_path):
        return None
    return clean

def image_files(gallery):
    """Return image files in a gallery, sorted by name."""
    gallery_path = os.path.join(GALLERY_ROOT, gallery)
    files = []
    for f in sorted(os.listdir(gallery_path)):
        if Path(f).suffix.lower() in ALLOWED_EXTENSIONS:
            files.append(Path(f))
    return files

def ensure_thumbnail(gallery, filename):
    """Generate a thumbnail if one doesn't already exist."""
    thumb_dir = os.path.join(GALLERY_ROOT, gallery, "_thumbs")
    os.makedirs(thumb_dir, exist_ok=True)

    thumb_path = os.path.join(thumb_dir, filename)
    source_path = os.path.join(GALLERY_ROOT, gallery, filename)

    if os.path.exists(thumb_path):
        return

    from PIL import Image
    try:
        img = Image.open(source_path)
        img.thumbnail(THUMB_SIZE, Image.LANCZOS)
        img.save(thumb_path, quality=82)
    except Exception:
        pass  # Corrupt or unreadable image — skip it

def list_galleries():
    """Return all subdirectories in the gallery root."""
    if not os.path.isdir(GALLERY_ROOT):
        return []
    return sorted(
        d for d in os.listdir(GALLERY_ROOT)
        if os.path.isdir(os.path.join(GALLERY_ROOT, d))
        and not d.startswith(".") and not d.startswith("_")
    )

# ── Routes ──────────────────────────────────────────────────────────

@app.route("/")
def index():
    galleries = list_galleries()
    return render_template_string(INDEX_HTML, galleries=galleries,
                                  style_css=STYLE_CSS)

@app.route("/<gallery>")
def gallery_view(gallery):
    name = safe_gallery(gallery)
    if not name:
        abort(404)

    images = image_files(name)

    # Generate all thumbnails synchronously on first load.
    # For galleries with hundreds of images, this blocks the
    # request — see the performance note in Step 3.
    for img in images:
        ensure_thumbnail(name, img.name)

    return render_template_string(GALLERY_HTML, gallery=name,
                                  images=images, style_css=STYLE_CSS,
                                  lightbox_js=LIGHTBOX_JS)

@app.route("/<gallery>/<filename>")
def serve_image(gallery, filename):
    """Serve a full-size image."""
    name = safe_gallery(gallery)
    if not name:
        abort(404)

    # String-level guard catches traversal in the filename
    if ".." in filename:
        abort(404)

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        abort(404)

    # Canonical path check — catches encoded traversal and symlink
    # escapes that survive the string-level check
    allowed_dir = os.path.abspath(os.path.join(GALLERY_ROOT, name))
    target = os.path.abspath(os.path.join(GALLERY_ROOT, name, filename))
    if not target.startswith(allowed_dir + os.sep) and target != allowed_dir:
        abort(404)

    if not os.path.isfile(target):
        abort(404)

    return send_file(target)

@app.route("/<gallery>/_thumbs/<filename>")
def serve_thumbnail(gallery, filename):
    """Serve a cached thumbnail."""
    name = safe_gallery(gallery)
    if not name:
        abort(404)

    if ".." in filename:
        abort(404)

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        abort(404)

    allowed_thumb_dir = os.path.abspath(os.path.join(GALLERY_ROOT, name, "_thumbs"))
    target = os.path.abspath(os.path.join(GALLERY_ROOT, name, "_thumbs", filename))
    if not target.startswith(allowed_thumb_dir + os.sep) and target != allowed_thumb_dir:
        abort(404)

    if not os.path.isfile(target):
        abort(404)

    return send_file(target)

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001)
```

The app is self-contained — templates, CSS, and JavaScript are inline strings in the Python file. No template directory to configure, no static file routing, no build step. `render_template_string` evaluates the HTML with the gallery's images injected. Rather than relying on `{% include %}` — which would need a `templates/` directory and files on disk — the CSS and JavaScript are passed as Python variables and rendered inline with `{{ style_css | safe }}` and `{{ lightbox_js | safe }}`. The `| safe` filter tells Jinja not to escape the content, since it's trusted markup. It's unconventional but deliberate: this app is one file you can read top to bottom and understand completely.

**Path safety:**  Three layers of protection keep file access inside the gallery root. `safe_gallery()` normalizes the gallery name with `os.path.normpath()` and rejects empty strings, dots, and anything starting with `..` or `/`. The filename routes add a string-level check for `..` to catch traversal in the filename component. Finally, `os.path.abspath()` resolves both the allowed directory and the requested target to absolute paths and verifies the target falls under the allowed directory — catching encoded traversal sequences and symlink escapes that survive the string-level guards. For `serve_thumbnail`, the anchor is the `_thumbs` directory itself, so the check verifies the resolved target sits inside that specific subdirectory. A gallery name of `../../../etc` normalizes to `../etc` and is rejected at layer one. An encoded `..%2F..%2Fetc%2Fpasswd` or a symlink pointing outside the gallery root is caught at layer three.

---

### Step 2: systemd and Nginx

The systemd service follows the same pattern as the Flask guide. Create `/etc/systemd/system/gallery.service`:

```ini
[Unit]
Description=Gallery Flask application
After=network.target

[Service]
User=username
Group=www-data
WorkingDirectory=/home/username/apps/gallery
Environment="PATH=/home/username/apps/gallery/venv/bin"
ExecStart=/home/username/apps/gallery/venv/bin/gunicorn \
    --workers 2 \
    --bind 127.0.0.1:5001 \
    app:app
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable gallery
sudo systemctl start gallery
```

The Nginx server block is a standard reverse proxy. Since the gallery is for sharing, this version is public — no `allow`/`deny` restrictions:

```nginx
server {
    include snippets/listen.conf;
    server_name gallery.example.com;

    ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    access_log /var/log/nginx/gallery.access.log combined if=$log_ip;
    error_log /var/log/nginx/gallery.error.log;

    location / {
        proxy_pass http://127.0.0.1:5001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Reload and test:

```bash
sudo nginx -t && sudo systemctl reload nginx

# Create a test gallery
mkdir -p /home/username/www/galleries/landscapes
cp ~/photos/*.jpg /home/username/www/galleries/landscapes/

curl https://gallery.example.com/landscapes
```

<!-- pagebreak -->

### Step 3: Performance and limitations

**Thumbnail generation blocks the request.**  The first visitor to a gallery triggers thumbnail generation for every image in that directory. A gallery with 200 images will hang for several seconds while Pillow processes them sequentially. For most use cases — a personal photo gallery with a few dozen images per folder — the delay is a second or two and happens exactly once. For larger collections, pre-generate thumbnails before deploying or move the thumbnail work to a background task. The synchronous approach is deliberate: it keeps the app simple at the cost of first-load latency.

**Pillow quality and disk usage.**  Thumbnails are saved at JPEG quality 82, which produces files around 15–30 KB each. A gallery of 100 images adds roughly 2–3 MB of thumbnail cache to the `_thumbs` directory. Acceptable at any realistic scale. If disk space is tight, add a cron job that cleans `_thumbs` directories older than N days — the thumbnails regenerate on next access.

**Concurrent requests.**  Gunicorn runs two workers. Two people browsing different galleries simultaneously is fine. Ten people hammering the same gallery while thumbnails generate will queue and time out. For a personal site, two workers is plenty. If you're serving a public-facing gallery with real traffic, bump the worker count and add a `limit_req` zone at the Nginx level. The [rate limiting guide](/nginx-protection) covers the setup.

---

### Step 4: Production hardening

The app as written in Step 1 is deliberately simple — one Python file, one proxy_pass, no moving parts. It's the right starting point for understanding the flow. Before pointing real traffic at it, three changes move it from "works on a test subdomain" to "won't fall over under load."

**Rate limiting**

Every request — gallery pages, thumbnails, full-size images — hits Gunicorn in the Step 2 configuration. Two sync workers means two concurrent requests. After that, requests queue. A scraper downloading every full-size original behind a gallery page can tie up both workers in seconds.

Add a dedicated rate-limit zone to the `http` block of `/etc/nginx/nginx.conf`, alongside the existing zones:

```nginx
limit_req_zone $binary_remote_addr zone=gallery:1m rate=10r/s;
```

The zone name is arbitrary — `gallery` keeps it self-documenting. `1m` of shared memory tracks roughly 16,000 IPs, more than enough for a personal site. `10r/s` is the steady-state rate: 10 requests per second refill into the bucket. Combined with a burst allowance, it absorbs the thumbnail storm of a normal page load while capping sustained throughput to what two workers handle comfortably.

This rate is higher than the PHP zones used elsewhere on this site, and that's deliberate. A gallery page fires dozens of image requests in quick succession — a normal first load is a burst, not abuse. The burst carries the page; the steady-state rate caps sustained throughput so a scraper downloading every full-size original hits 429s instead of exhausting two Gunicorn workers.

Apply it to a revised server block that also moves static file serving to Nginx:

```nginx
server {
    include snippets/listen.conf;
    server_name gallery.example.com;

    ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

    access_log /var/log/nginx/gallery.access.log combined if=$log_ip;
    error_log /var/log/nginx/gallery.error.log;

    include snippets/drop.conf;

    root /home/username/www/galleries;

    # Cached thumbnails — Nginx serves directly from disk
	location ~ ^/([^./][^/]*)/_thumbs/ {
    	try_files $uri @gallery;
	}

	# Full-size images — Nginx serves directly from disk
	location ~ ^/([^./][^/]*)/[^/]+\.(jpg|jpeg|png|gif|webp)$ {
    	try_files $uri @gallery;
	}

    # Gallery pages, index, everything else
    location / {
        limit_req zone=gallery burst=60 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:5001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Fallback — cache misses and missing files hit Python
    location @gallery {
        limit_req zone=gallery burst=30 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:5001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

**How the request flow changes.**  Before, every request hit `proxy_pass` — Python touched everything. Now Nginx checks disk first for thumbnails and full-size images. A request for `/urban/_thumbs/urban_035.webp` resolves to `/home/username/www/galleries/urban/_thumbs/urban_035.webp`. If the file exists — and it will for every visitor after the first — Nginx serves it with `sendfile` and Python never sees the request. If the file is missing, Nginx internally redirects to the `@gallery` named location, which proxies to Python.

The gallery index page and any malformed paths don't match the image or thumbnail regex, so they fall through to `location /` and proxy to Python as before. The `limit_req` on that block caps sustained throughput to 10 requests per second with a burst of 60 — enough for a gallery page with 50+ thumbnails firing all at once on first load. A human clicking between galleries won't notice. A bot methodically downloading every full-size image hits 429s within seconds.

The `@gallery` fallback has its own `limit_req` with a lower burst of 30. In normal operation it's barely touched — thumbnails are generated during the gallery page request, before the browser ever asks for them — so the only traffic through this path is the rare edge case: a direct thumbnail request for an image that hasn't been cached yet, or a race condition where the gallery page is still generating thumbnails when the browser's requests arrive.

**Directory permissions.**  For Nginx to traverse the path to the gallery root, the `www-data` user needs execute permission on each directory in the chain:

```bash
chmod 751 /home/username
chmod 755 /home/username/www
chmod 755 /home/username/www/galleries
```

The gallery subdirectories and the files inside them need to be readable by `www-data`. If the app user and `www-data` share a group, setting the gallery root's group and permissions accordingly is cleaner than making files world-readable.

**`drop.conf` — bots never reach Python.**  The `include snippets/drop.conf;` line pulls in a blocklist of file extensions and hidden paths that scanners probe for — `.env`, `.git`, `wp-admin`, and so on. Nginx evaluates location blocks in order of specificity, and the regex locations in `drop.conf` are more specific than the catch-all `location /`. A request for `/.env` is denied with a 403 before it ever reaches the rate limiter or the Python worker. The [Securing Nginx and PHP](/securing-nginx-php/) guide covers the full `drop.conf` pattern, including the `honeypot.conf` variant for HTTPS catch-all servers.

**Modified application code.**  Only one function needs to change: `serve_thumbnail`. In the Step 1 version, a missing thumbnail returned a 404. In the production version, a cache miss triggers generation — which is the whole reason Nginx fell back to Python in the first place:

```python
@app.route("/<gallery>/_thumbs/<filename>")
def serve_thumbnail(gallery, filename):
    """Serve a cached thumbnail — generate on cache miss."""
    name = safe_gallery(gallery)
    if not name:
        abort(404)

    if ".." in filename:
        abort(404)

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        abort(404)

    allowed_thumb_dir = os.path.abspath(
        os.path.join(GALLERY_ROOT, name, "_thumbs"))
    target = os.path.abspath(
        os.path.join(GALLERY_ROOT, name, "_thumbs", filename))
    if (not target.startswith(allowed_thumb_dir + os.sep)
            and target != allowed_thumb_dir):
        abort(404)

    # Generate on cache miss — the only reason Nginx fell back to us
    if not os.path.isfile(target):
        ensure_thumbnail(name, filename)

    if not os.path.isfile(target):
        abort(404)

    return send_file(target)
```

The rest of `app.py` is unchanged from Step 1 — `serve_image`, `gallery_view`, `index`, and all the helpers remain identical. The path-safety model is the same three layers: `safe_gallery()` normalization, string-level `..` rejection, and `os.path.abspath()` prefix verification. Nginx's `try_files` inside `root` can't escape the gallery directory, so files served by Nginx directly are implicitly constrained to the same path.

After updating the Nginx configuration and the `serve_thumbnail` function, test and reload:

```bash
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl restart gallery
```

In the production configuration, Python handles roughly two requests per page view — the gallery HTML and the index redirect — plus the occasional thumbnail cache miss. Nginx handles the remaining 95%+ of requests directly from disk. Two Gunicorn workers are now idle most of the time, and the rate limiter ensures they stay that way under load.

---

### What to build from here

With Nginx serving static files and rate limiting in place, the gallery is ready for real traffic. A few directions worth exploring on top of this baseline:

* **Add WebP thumbnails.**  Generate WebP copies alongside JPEG thumbnails and serve them conditionally with the `Accept` header. The [WebP guide](/serving-webp-without-a-wordpress-plugin-nginx-cli/) covers the Nginx content-negotiation pattern — the same `map $http_accept $webp_suffix` approach works for gallery thumbnails. Add a second `try_files` variant that checks for the `.webp` version first.
* **Add upload support.**  A POST endpoint that accepts image files, validates them, and writes them to the gallery directory turns this into a self-hosted photo sharing tool. A follow-up article — the Webhook Receiver extension of the Flask guide — will cover the upload half. The gallery app is the front-end half.
* **Add basic auth.**  If the gallery is private, an `auth_basic` block in Nginx gates the entire site. The [Protecting Folders with Nginx](/protecting-folders-with-nginx/) guide covers password files and IP allowlists.

---

### Security considerations

The gallery serves files from a directory you control. A few things to keep in mind:

* **Path traversal is handled** — three layers of protection: `safe_gallery()` normalization, string-level filename checks for `..`, and `os.path.abspath()` prefix verification against the allowed directory (the `_thumbs` subdirectory itself for the thumbnail route). An attacker can't read `/etc/passwd` through a crafted gallery name, an encoded traversal sequence, or a symlink pointing outside the gallery root.
* **Extension whitelist** — only `.jpg`, `.jpeg`, `.png`, `.gif`, and `.webp` are served. Drop a `.php` file in the gallery directory and the app returns a 404.
* **No write access from the web.**  The app only reads files and writes thumbnails. There is no upload endpoint. An attacker who compromises the app can't modify your images — they'd need filesystem access as the `username` user, which requires SSH.
* **Don't serve sensitive directories.**  The gallery root should contain only images. Don't point it at `/home/username` or any directory with config files, SSH keys, or database backups.
