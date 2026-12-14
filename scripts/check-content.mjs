import fs from "fs";
import path from "path";
import matter from "gray-matter";

const KNOWN_TAGS = new Set([
  "accessibility", "ai", "archived", "bludit", "cli", "cloudflare",
  "development", "fail2ban", "hardening", "images", "nginx", "performance",
  "php", "php-fpm", "proxy", "python", "security", "ssh", "ssl",
  "tailscale", "wordpress",
]);

const KNOWN_CATEGORIES = new Set([
  "cms-guides", "discussion", "nginx", "security",
]);

const errors = [];

for (const dir of ["content/posts", "content/pages"]) {
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".md")) continue;
    const { data } = matter(fs.readFileSync(path.join(dir, file), "utf8"));

    for (const tag of data.tags ?? []) {
      if (!KNOWN_TAGS.has(tag)) {
        errors.push(`${dir}/${file}: unknown tag "${tag}"`);
      }
    }
    if (data.category && !KNOWN_CATEGORIES.has(data.category)) {
      errors.push(`${dir}/${file}: unknown category "${data.category}"`);
    }
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("content OK");
