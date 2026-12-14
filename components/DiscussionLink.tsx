import { SITE } from "@/lib/config";

export function DiscussionLink({ discussion }: { discussion: number }) {
  return (
    <p className="discussion-link">
      <a
        href={`https://github.com/${SITE.github}/discussions/${discussion}`}
        target="_blank"
        rel="noopener"
      >
        Discuss this article on GitHub
      </a>
    </p>
  );
}
