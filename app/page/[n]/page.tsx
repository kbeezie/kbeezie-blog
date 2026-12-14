import { getAllPosts } from "@/lib/content";
import { POSTS_PER_PAGE } from "@/lib/config";
import { PostCard } from "@/components/PostCard";
import { ListingPagination } from "@/components/ListingPagination";

export const dynamicParams = false;

export function generateStaticParams() {
  const posts = getAllPosts();
  const totalPages = Math.max(1, Math.ceil(posts.length / POSTS_PER_PAGE));
  return Array.from({ length: totalPages - 1 }, (_, i) => ({ n: String(i + 2) }));
}

export default async function BlogPage({ params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  const pageNum = Math.max(2, parseInt(n, 10));
  const posts = getAllPosts();
  const totalPages = Math.max(1, Math.ceil(posts.length / POSTS_PER_PAGE));
  const start = (pageNum - 1) * POSTS_PER_PAGE;
  const pagePosts = posts.slice(start, start + POSTS_PER_PAGE);

  return (
    <>
      {pagePosts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
      <ListingPagination type="home" current={pageNum} total={totalPages} />
    </>
  );
}
