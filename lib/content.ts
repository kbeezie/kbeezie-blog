import fs from "fs";
import path from "path";
import matter from "gray-matter";

const postsDir = path.join(process.cwd(), "content/posts");
const pagesDir = path.join(process.cwd(), "content/pages");

export type Archived = {
  originalDate?: string;
  note: string;
};

type AuditMeta = { label: string; value: string };
type AuditUpdate = { date: string; text: string };

export type Audit = {
  summary: string;
  lastAudit?: string;
  meta?: AuditMeta[];
  compatibility?: string;
  scope?: string;
  references?: string;
  updates?: AuditUpdate[];
};

export type Post = {
  slug: string;
  title: string;
  date: string;
  updated?: string;
  discussion?: number;
  summary?: string;
  category?: string;
  tags: string[];
  content: string;
  type: "post" | "page";
  audit?: Audit;
  position: number;
  archived?: Archived;
};

// Coerce frontmatter dates to plain strings. js-yaml's default schema turns
// an UNQUOTED `date: 2026-06-03` into a Date object, which has no
// .localeCompare and crashes the sort below. This normalizes everything
// back to "YYYY-MM-DD".
function asDateString(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string") return value;
  return undefined;
}

function readDir(dir: string, type: "post" | "page"): Post[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((file) => {
      const raw = fs.readFileSync(path.join(dir, file), "utf8");
      const { data, content } = matter(raw);
    return {
  slug: file.replace(/\.md$/, ""),
  title: data.title ?? "",
  date: asDateString(data.date) ?? "",
  updated: asDateString(data.updated),
  discussion: data.discussion ?? undefined,
  summary: data.summary ?? "",
  category: data.category,
  tags: data.tags ?? [],
  content,
  type,
  audit: data.audit ?? undefined,
  position: data.position ?? 0,
  archived: data.archived ?? undefined,
};

    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function getAllPosts(): Post[] {
  return readDir(postsDir, "post")
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function getAllPages(): Post[] {
  return readDir(pagesDir, "page")
    .sort((a, b) => a.position - b.position);
}
export function getBySlug(slug: string): Post | undefined {
  return [...getAllPosts(), ...getAllPages()].find((p) => p.slug === slug);
}

export function getAllTags(): { tag: string; posts: Post[] }[] {
  const map = new Map<string, Post[]>();
  for (const post of getAllPosts()) {
    for (const tag of post.tags) {
      if (!map.has(tag)) map.set(tag, []);
      map.get(tag)!.push(post);
    }
  }
  return Array.from(map.entries())
    .map(([tag, posts]) => ({ tag, posts }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

export function getAllCategories(): { category: string; posts: Post[] }[] {
  const map = new Map<string, Post[]>();
  for (const post of getAllPosts()) {
    if (!post.category) continue;
    if (!map.has(post.category)) map.set(post.category, []);
    map.get(post.category)!.push(post);
  }
  return Array.from(map.entries())
    .map(([category, posts]) => ({ category, posts }))
    .sort((a, b) => a.category.localeCompare(b.category));
}
