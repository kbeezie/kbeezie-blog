import { Marked } from "marked";
import markedShiki from "marked-shiki";
import { codeToHtml } from "shiki";

const LANGS = new Set([
  "bash",
  "sh",
  "shell",
  "nginx",
  "conf",
  "ini",
  "python",
  "php",
  "javascript",
  "typescript",
  "json",
  "cron",
  "markdown",
  "text",
  "plaintext",
]);

const marked = new Marked();

marked.use(
  markedShiki({
    async highlight(code, lang) {
      const safeLang = lang && LANGS.has(lang) ? lang : "text";
      try {
        return await codeToHtml(code, {
          lang: safeLang,
          theme: "vitesse-light",
          transformers: [
            {
              pre(node) {
                node.properties = node.properties || {};
                node.properties["data-lang"] = safeLang;
                return node;
              },
            },
          ],
        });
      } catch {
        return await codeToHtml(code, {
          lang: "text",
          theme: "vitesse-light",
        });
      }
    },
  })
);

function convertCallouts(content: string): string {
  // Protect fenced code blocks so a literal `:::` inside one is never
  // mistaken for a callout delimiter.
  const fences: string[] = [];
  content = content.replace(/^```[\s\S]*?^```/gm, (block) => {
    fences.push(block);
    return `\u0000FENCE${fences.length - 1}\u0000`;
  });

  // 1. Cards first so cardgrid nesting resolves before generic callouts.
  content = content.replace(
    /:::card\n([\s\S]*?):::/g,
    (_, body) => `<div class="card-cell">\n\n${body.trim()}\n\n</div>`
  );

  content = content.replace(
    /:::cardgrid\n([\s\S]*?):::/g,
    (_, body) => `<div class="card-grid">\n\n${body.trim()}\n\n</div>`
  );

  // 2. Generic callouts.
  content = content.replace(
    /:::(\w+)\n([\s\S]*?):::/g,
    (_, type, body) =>
      `<div class="callout callout-${type}">\n\n${body.trim()}\n\n</div>`
  );

  // Restore protected code blocks.
  content = content.replace(/\u0000FENCE(\d+)\u0000/g, (_, i) => fences[+i]);

  return content;
}

export async function renderMarkdown(content: string): Promise<string> {
  const processed = convertCallouts(content);
  return marked.parse(processed);
}
