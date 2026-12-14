import { SITE } from "@/lib/config";
import { getAllPosts, getBySlug } from "@/lib/content";
import { splitParts } from "@/lib/pagination";
import { renderMarkdown } from "@/lib/markdown";
import { Pagination } from "@/components/Pagination";
import { TechnicalAudit } from "@/components/TechnicalAudit";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DiscussionLink } from "@/components/DiscussionLink";

export const dynamicParams = false;

export function generateStaticParams() {
  const params: { slug: string; n: string }[] = [];
  for (const post of getAllPosts()) {
    const count = splitParts(post.content).length;
    for (let n = 2; n <= count; n++) {
      params.push({ slug: post.slug, n: String(n) });
    }
  }
  return params;
}

export async function generateMetadata({ params }: {
  params: Promise<{ slug: string; n: string }>
}): Promise<Metadata> {
  const { slug, n } = await params;
  const page = getBySlug(slug);
  if (!page) return {};
  return {
    title: `${page.title} (Page ${n})`,
    alternates: { canonical: `${SITE.url.replace(/\/$/, "")}/${slug}/` },
  };
}

export default async function Section({ params }: {
  params: Promise<{ slug: string; n: string }>
}) {
  const { slug, n } = await params;   // ← await the promise
  const page = getBySlug(slug);
  if (!page) notFound();

  const parts = splitParts(page.content);
  const total = parts.length;
  const current = Math.min(Math.max(1, parseInt(n)), total);
  const html = await renderMarkdown(parts[current - 1] ?? "");

  return (
    <>
      <article className="posts-entry fbox blogposts-single card mb-4 shadow-sm">
        <header className="entry-header">
          <h2 className="entry-title">{page.title}</h2>
        </header>
        <div className="entry-content" dangerouslySetInnerHTML={{ __html: html }} />
        {page.audit && current === total && <TechnicalAudit audit={page.audit} />}
        {page.discussion && <DiscussionLink discussion={page.discussion} />}
      </article>

      <Pagination slug={page.slug} current={current} total={total} />
    </>
  );
}
