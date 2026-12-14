import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAllTags } from "@/lib/content";
import { POSTS_PER_PAGE, SITE } from "@/lib/config";
import { PostCard } from "@/components/PostCard";
import { ListingPagination } from "@/components/ListingPagination";

export const dynamicParams = false;

export function generateStaticParams() {
  const params: { tag: string; n: string }[] = [];
  for (const { tag, posts } of getAllTags()) {
    const totalPages = Math.ceil(posts.length / POSTS_PER_PAGE);
    for (let n = 2; n <= totalPages; n++) {
      params.push({ tag, n: String(n) });
    }
  }
  return params;
}

export async function generateMetadata({ params }: {
  params: Promise<{ tag: string; n: string }>
}): Promise<Metadata> {
  const { tag, n } = await params;
  return {
    title: `Tag: ${tag} (Page ${n})`,
    description: `Archive of posts tagged ${tag}.`,
    alternates: { canonical: `${SITE.url.replace(/\/$/, "")}/tag/${tag}/` },
  };
}

export default async function TagPageNum({ params }: {
  params: Promise<{ tag: string; n: string }>
}) {
  const { tag, n } = await params;
  const pageNum = Math.max(2, parseInt(n, 10));
  const entry = getAllTags().find((t) => t.tag === tag);

  if (!entry) notFound();

  const totalPages = Math.max(1, Math.ceil(entry.posts.length / POSTS_PER_PAGE));
  const start = (pageNum - 1) * POSTS_PER_PAGE;
  const posts = entry.posts.slice(start, start + POSTS_PER_PAGE);

  return (
    <>
      <h2 className="archive-title">Tag: {tag}</h2>
      {posts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
      <ListingPagination type="tag" slug={tag} current={pageNum} total={totalPages} />
    </>
  );
}
