import type { Audit } from "@/lib/content";
import { renderMarkdown } from "@/lib/markdown";

export async function TechnicalAudit({ audit }: { audit: Audit }) {
  const summary = await renderMarkdown(audit.summary);
  const lastAudit = audit.lastAudit ?? null;
  const compatibility = audit.compatibility
    ? await renderMarkdown(audit.compatibility)
    : null;
  const scope = audit.scope
    ? await renderMarkdown(audit.scope)
    : null;
  const references = audit.references
    ? await renderMarkdown(audit.references)
    : null;
  const updates = await Promise.all(
    (audit.updates ?? []).map(async (u) => ({
      ...u,
      text: await renderMarkdown(u.text),
    }))
  );

  return (
    <div className="audit-box">
      <strong className="audit-title">Technical Audit Summary</strong>
      <p className="audit-body" dangerouslySetInnerHTML={{ __html: summary }} />
      <div className="audit-meta">
        {lastAudit && (
          <div>
            <strong>Last Audit:</strong> {lastAudit}
          </div>
        )}
        {(audit.meta ?? []).map((m) => (
          <div key={m.label}>
            <strong>{m.label}:</strong> {m.value}
          </div>
        ))}
      </div>

      {compatibility && (
        <p className="audit-scope">
          <strong>Compatibility:</strong>{" "}
          <span dangerouslySetInnerHTML={{ __html: compatibility }} />
        </p>
      )}

      {scope && (
        <p className="audit-scope">
          <strong>Scope:</strong>{" "}
          <span dangerouslySetInnerHTML={{ __html: scope }} />
        </p>
      )}

      {references && (
        <p className="audit-scope">
          <strong>References:</strong>{" "}
          <span dangerouslySetInnerHTML={{ __html: references }} />
        </p>
      )}

      {updates.map((u, i) => (
        <p key={`${u.date}-${i}`} className="audit-update">
          <strong>{u.date}:</strong>{" "}
          <span dangerouslySetInnerHTML={{ __html: u.text }} />
        </p>
      ))}
    </div>
  );
}
