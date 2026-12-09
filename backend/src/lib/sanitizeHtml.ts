import sanitizeHtml from "sanitize-html";

/**
 * Tiptap emits HTML. Job descriptions are authored by HR and rendered on a
 * public page, so the string is untrusted by the time it reaches a browser.
 * Sanitize on write (this function) and again on render in the frontend.
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p",
    "br",
    "strong",
    "em",
    "u",
    "s",
    "h2",
    "h3",
    "h4",
    "ul",
    "ol",
    "li",
    "blockquote",
    "code",
    "pre",
    "a",
  ],
  allowedAttributes: { a: ["href", "target", "rel"] },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer" }),
  },
};

export function sanitizeRichText(html: unknown): string | null {
  if (typeof html !== "string" || !html.trim()) return null;
  const clean = sanitizeHtml(html, OPTIONS).trim();
  return clean || null;
}
