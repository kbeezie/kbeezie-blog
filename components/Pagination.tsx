import Link from "next/link";
import { sectionUrl } from "@/lib/pagination";

export function Pagination({ slug, current, total }: {
  slug: string; current: number; total: number;
}) {
  if (total <= 1) return null;
  return (
    <nav aria-label="Page sections">
      <ul className="pagination justify-content-center">
        {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
          <li key={n} className={`page-item ${n === current ? "active" : ""}`}>
            {n === current ? (
              <span className="page-link" aria-current="page">{n}</span>
            ) : (
              <Link className="page-link" href={sectionUrl(slug, n)}>{n}</Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

