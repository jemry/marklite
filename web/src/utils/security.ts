/**
 * Security utilities for escaping untrusted text before HTML rendering
 * and validating URLs / local asset paths across the WebView boundary.
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export function escapeHtml(input: unknown): string {
  const str = input === null || input === undefined ? '' : String(input);
  return str.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] || ch);
}

export function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const ALLOWED_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(?:[?#].*)?$/i;

export function isSafeLocalImagePath(rawPath: string): boolean {
  if (!rawPath || rawPath.includes('\0')) return false;
  return ALLOWED_IMAGE_EXT_RE.test(rawPath);
}
