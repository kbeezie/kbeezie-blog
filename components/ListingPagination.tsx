import Link from "next/link";
import { listingUrl } from "@/lib/pagination";

export function ListingPagination({
  type,
  slug = "",
  current,
  total,
}: {
  type: "home" | "tag" | "category";
  slug?: string;
  current: number;
  total: number;
}) {
  if (total <= 1) return null;

  return (
    <nav aria-label="Page navigation">
      <ul className="pagination justify-content-center">
        {Array.from({ length: total }, (_, i) => i + 1).map((num) => (
          <li key={num} className={`page-item ${num === current ? "active" : ""}`}>
            <Link className="page-link" href={listingUrl(type, slug, num)}>
              {num}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
