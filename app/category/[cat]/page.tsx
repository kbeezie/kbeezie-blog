import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAllCategories } from "@/lib/content";
import { POSTS_PER_PAGE, SITE } from "@/lib/config";
import { PostCard } from "@/components/PostCard";
import { ListingPagination } from "@/components/ListingPagination";

export const dynamicParams = false;

export function generateStaticParams() {
  return getAllCategories().map(({ category }) => ({ cat: category }));
}

export async function generateMetadata({ params }: {
  params: Promise<{ cat: string }>
}): Promise<Metadata> {
  const { cat } = await params;
  return {
    title: `Category: ${cat}`,
    description: `Archive of posts in the ${cat} category.`,
    alternates: { canonical: `${SITE.url.replace(/\/$/, "")}/category/${cat}/` },
  };
}

export default async function CategoryPage({ params }: {
  params: Promise<{ cat: string }>
}) {
  const { cat } = await params;
  const entry = getAllCategories().find((c) => c.category === cat);

  if (!entry) notFound();

  const totalPages = Math.max(1, Math.ceil(entry.posts.length / POSTS_PER_PAGE));
  const posts = entry.posts.slice(0, POSTS_PER_PAGE);

  return (
    <>
      <h2 className="archive-title">Category: {cat}</h2>
      {posts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
      <ListingPagination type="category" slug={cat} current={1} total={totalPages} />
    </>
  );
}
