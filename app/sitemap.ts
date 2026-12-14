import type { MetadataRoute } from "next";
import { getAllPosts, getAllPages, getAllTags, getAllCategories } from "@/lib/content";
import { SITE } from "@/lib/config";

export const dynamic = "force-static";

// Frontmatter dates are "YYYY-MM-DD" strings. Emit them verbatim — never run
// them through new Date(), which parses naive values in the build machine's
// local timezone and shifts the timestamp.
function dayPart(dateStr: string): string {
  return dateStr.slice(0, 10);
}

export default function sitemap(): MetadataRoute.Sitemap {
  const base = SITE.url.replace(/\/$/, "");
  const posts = getAllPosts();
  const fallback = new Date().toISOString().slice(0, 10);
  const newest = posts.length ? dayPart(posts[0].date) : fallback;

  const entries: MetadataRoute.Sitemap = [
    {
      url: `${base}/`,
      lastModified: newest,
      changeFrequency: "weekly",
      priority: 1,
    },
  ];

  for (const post of posts) {
    entries.push({
      url: `${base}/${post.slug}/`,
      lastModified: dayPart(post.updated ?? post.date),
      changeFrequency: "monthly",
      priority: 0.7,
    });
  }

  for (const page of getAllPages()) {
    entries.push({
      url: `${base}/${page.slug}/`,
      lastModified: dayPart(page.updated ?? page.date),
      changeFrequency: "monthly",
      priority: 0.5,
    });
  }

  for (const { tag, posts: tagPosts } of getAllTags()) {
    entries.push({
      url: `${base}/tag/${tag}/`,
      lastModified: tagPosts.length ? dayPart(tagPosts[0].date) : newest,
      changeFrequency: "weekly",
      priority: 0.3,
    });
  }

  for (const { category, posts: catPosts } of getAllCategories()) {
    entries.push({
      url: `${base}/category/${category}/`,
      lastModified: catPosts.length ? dayPart(catPosts[0].date) : newest,
      changeFrequency: "weekly",
      priority: 0.3,
    });
  }

  return entries;
}
