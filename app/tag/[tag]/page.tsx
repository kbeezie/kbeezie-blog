import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAllTags } from "@/lib/content";
import { POSTS_PER_PAGE, SITE } from "@/lib/config";
import { PostCard } from "@/components/PostCard";
import { ListingPagination } from "@/components/ListingPagination";

export const dynamicParams = false;

export function generateStaticParams() {
  return getAllTags().map(({ tag }) => ({ tag }));
}

export async function generateMetadata({ params }: {
  params: Promise<{ tag: string }>
}): Promise<Metadata> {
  const { tag } = await params;
  return {
    title: `Tag: ${tag}`,
    description: `Archive of posts tagged ${tag}.`,
    alternates: { canonical: `${SITE.url.replace(/\/$/, "")}/tag/${tag}/` },
  };
}

export default async function TagPage({ params }: { params: Promise<{ tag: string }> }) {
  const { tag } = await params;
  const entry = getAllTags().find((t) => t.tag === tag);

  if (!entry) notFound();

  const totalPages = Math.max(1, Math.ceil(entry.posts.length / POSTS_PER_PAGE));
  const posts = entry.posts.slice(0, POSTS_PER_PAGE);

  return (
    <>
      <h2 className="archive-title">Tag: {tag}</h2>
      {posts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
      <ListingPagination type="tag" slug={tag} current={1} total={totalPages} />
    </>
  );
}
