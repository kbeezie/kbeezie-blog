import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAllCategories } from "@/lib/content";
import { POSTS_PER_PAGE, SITE } from "@/lib/config";
import { PostCard } from "@/components/PostCard";
import { ListingPagination } from "@/components/ListingPagination";

export const dynamicParams = false;

export function generateStaticParams() {
  const params: { cat: string; n: string }[] = [];
  for (const { category, posts } of getAllCategories()) {
    const totalPages = Math.ceil(posts.length / POSTS_PER_PAGE);
    for (let n = 2; n <= totalPages; n++) {
      params.push({ cat: category, n: String(n) });
    }
  }
  return params;
}

export async function generateMetadata({ params }: {
  params: Promise<{ cat: string; n: string }>
}): Promise<Metadata> {
  const { cat, n } = await params;
  return {
    title: `Category: ${cat} (Page ${n})`,
    description: `Archive of posts in the ${cat} category.`,
    alternates: { canonical: `${SITE.url.replace(/\/$/, "")}/category/${cat}/` },
  };
}

export default async function CategoryPageNum({ params }: {
  params: Promise<{ cat: string; n: string }>
}) {
  const { cat, n } = await params;
  const pageNum = Math.max(2, parseInt(n, 10));
  const entry = getAllCategories().find((c) => c.category === cat);

  if (!entry) notFound();

  const totalPages = Math.max(1, Math.ceil(entry.posts.length / POSTS_PER_PAGE));
  const start = (pageNum - 1) * POSTS_PER_PAGE;
  const posts = entry.posts.slice(start, start + POSTS_PER_PAGE);

  return (
    <>
      <h2 className="archive-title">Category: {cat}</h2>
      {posts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
      <ListingPagination type="category" slug={cat} current={pageNum} total={totalPages} />
    </>
  );
}
