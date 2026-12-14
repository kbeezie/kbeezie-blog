import Link from "next/link";

export default function NotFound() {
  return (
    <article className="fbox page-entry blogposts-single card mb-4 shadow-sm">
      <header className="entry-header">
        <h2 className="entry-title">Page not found</h2>
      </header>
      <div className="entry-content">
        <p>That path doesn't exist. It may have moved, or the URL is mistyped.</p>
        <p>
          <Link href="/">Back to the front page</Link>, or try the{" "}
          <Link href="/start-here/">Start here</Link> guide.
        </p>
      </div>
    </article>
  );
}
