import { getAllPosts } from "@/lib/content";
import { POSTS_PER_PAGE } from "@/lib/config";
import { PostCard } from "@/components/PostCard";
import { ListingPagination } from "@/components/ListingPagination";

export default function Page() {
  const posts = getAllPosts();
  const totalPages = Math.max(1, Math.ceil(posts.length / POSTS_PER_PAGE));
  const pagePosts = posts.slice(0, POSTS_PER_PAGE);

  return (
    <>
      {pagePosts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
      <ListingPagination type="home" current={1} total={totalPages} />
    </>
  );
}
