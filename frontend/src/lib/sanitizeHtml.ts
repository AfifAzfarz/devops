import DOMPurify from 'dompurify';

/**
 * Render-side counterpart of backend/src/lib/sanitizeHtml.ts. Rich-text job
 * descriptions are stored as HTML and may be shown on the public careers site,
 * so they are untrusted data even when they came from an HR account.
 */
export function sanitizeRichTextHtml(html: string | null | undefined): string {
  if (!html) return '';
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'p', 'br', 'strong', 'em', 'u', 's', 'h2', 'h3', 'h4',
      'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'a',
    ],
    ALLOWED_ATTR: ['href', 'target', 'rel'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  });
}
