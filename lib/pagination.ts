const PAGE_BREAK = "<!-- pagebreak -->";

export function splitParts(content: string): string[] {
  return content
    .split(PAGE_BREAK)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function sectionUrl(slug: string, section: number): string {
  return section <= 1 ? `/${slug}/` : `/${slug}/page/${section}/`;
}

export function listingUrl(
  type: "home" | "tag" | "category",
  slug = "",
  page = 1
): string {
  if (page <= 1) {
    return type === "home" ? "/" : `/${type}/${slug}/`;
  }
  return type === "home"
    ? `/page/${page}/`
    : `/${type}/${slug}/page/${page}/`;
}
