import Link from "next/link";
import { SITE } from "@/lib/config";
import { getAllPosts, getAllPages, getBySlug } from "@/lib/content";
import { splitParts } from "@/lib/pagination";
import { renderMarkdown } from "@/lib/markdown";
import { Pagination } from "@/components/Pagination";
import { TechnicalAudit } from "@/components/TechnicalAudit";
import { ArchiveNotice } from "@/components/ArchiveNotice";
import { notFound } from "next/navigation";
import { DiscussionLink } from "@/components/DiscussionLink";
import type { Metadata } from "next";

export const dynamicParams = false;

export function generateStaticParams() {
  return [...getAllPosts(), ...getAllPages()].map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params;
  const page = getBySlug(slug);
  if (!page) return {};
  return {
    title: page.title,
    description: page.summary,
    alternates: { canonical: `${SITE.url.replace(/\/$/, "")}/${page.slug}/` },
  };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;   // ← await the promise
  const page = getBySlug(slug);
  if (!page) notFound();

  const isPublished = page.type === "post";
  const parts = splitParts(page.content);
  const total = parts.length;
  const html = await renderMarkdown(parts[0] ?? "");

  return (
    <>
      <article
        id={isPublished ? `post-${page.slug}` : undefined}
        className={`${
          isPublished ? "posts-entry fbox blogposts-single" : "fbox page-entry blogposts-single"
        } card mb-4 shadow-sm`}
      >
        <header className="entry-header">
          <h2 className="entry-title">{page.title}</h2>
          {isPublished && (
            <div className="post-meta-single">
              <span className="posted-on">{page.date}</span>
              {page.category && (
                <span className="cat-links">
                  {" "}in{" "}
                  <Link href={`/category/${page.category}/`}>{page.category}</Link>
                </span>
              )}
            </div>
          )}
        </header>
        {page.archived && (
          <ArchiveNotice archived={page.archived} date={page.date} />
        )}
        <div className="entry-content" dangerouslySetInnerHTML={{ __html: html }} />
        {page.audit && parts.length <= 1 && <TechnicalAudit audit={page.audit} />}
        {page.discussion && <DiscussionLink discussion={page.discussion} />}
        {isPublished && page.tags.length > 0 && (
          <footer className="entry-footer">
            <span className="tags-links">
              Tags:{" "}
              {page.tags.map((tag, i) => (
                <span key={tag}>
                  {i > 0 && ", "}
                  <Link href={`/tag/${tag}/`} rel="tag">
                    {tag}
                  </Link>
                </span>
              ))}
            </span>
          </footer>
        )}
      </article>

      {total > 1 && <Pagination slug={page.slug} current={1} total={total} />}
    </>
  );
}
