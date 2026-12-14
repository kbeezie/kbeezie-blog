import Link from "next/link";
import type { Post } from "@/lib/content";

export function PostCard({ post }: { post: Post }) {
  return (
    <article className="posts-entry fbox blogposts-list card mb-4 shadow-sm">
      <header className="entry-header">
        <h2 className="entry-title">
          <Link href={`/${post.slug}/`} rel="bookmark">
            {post.title}
          </Link>
        </h2>
      </header>
      <div className="entry-content">
        {post.summary?.trim() ?? ""}
      </div>
    </article>
  );
}
