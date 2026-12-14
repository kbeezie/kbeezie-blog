import { renderMarkdown } from "@/lib/markdown";
import type { Archived } from "@/lib/content";

export async function ArchiveNotice({ archived, date }: { archived: Archived; date: string }) {
  const original = archived.originalDate ?? date;
  const body = await renderMarkdown(archived.note);

  return (
    <div className="archive-notice">
      <p className="archive-notice-title">
        ⚠️ Archived — Originally published {original}
      </p>
      <div
        className="archive-notice-body"
        dangerouslySetInnerHTML={{ __html: body }}
      />
    </div>
  );
}
