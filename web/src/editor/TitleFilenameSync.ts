import { validateEntryName } from '../projects/FileOps';
import type { DocFormat } from './FileFormat';

/**
 * Project convention filenames (case-insensitive) that should never trigger
 * automatic rename or rename-sync banners when their leading H1 is edited.
 */
export const PROTECTED_DOC_FILENAMES = new Set([
  'readme.md',
  'agents.md',
  'claude.md',
  'claude.local.md',
  'changelog.md',
  'license.md',
  'contributing.md',
  'index.md',
  'todo.md'
]);

const DEFAULT_PLACEHOLDER_TITLES = new Set(['新文档', 'untitled']);

export function isProtectedDocFilename(fileName: string): boolean {
  return PROTECTED_DOC_FILENAMES.has(String(fileName ?? '').trim().toLowerCase());
}

/**
 * Strip common inline Markdown formatting from a heading line to obtain clean plain text.
 */
function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

/**
 * Extract the leading ATX H1 heading (`# Title`) from a Markdown body (without frontmatter).
 * Returns null if the first non-empty line is not an H1 or has no text.
 */
export function extractLeadingH1Title(markdownBody: string): string | null {
  const lines = String(markdownBody ?? '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^#\s+(.+?)(?:\s+#+)?$/.exec(trimmed);
    if (!match) return null;
    const text = stripInlineMarkdown(match[1]);
    return text || null;
  }
  return null;
}

/**
 * Extract the extension (including leading dot) of a filename, defaulting to `.md`.
 */
export function getFilenameExtension(fileName: string, fallback = '.md'): string {
  const m = /(\.[^.]+)$/.exec(String(fileName ?? '').trim());
  return m ? m[1] : fallback;
}

/**
 * Strip the extension from a filename.
 */
export function getFilenameStem(fileName: string): string {
  return String(fileName ?? '').trim().replace(/\.[^.]+$/, '');
}

/**
 * Trim a string so its UTF-8 byte length does not exceed `maxBytes`.
 */
function truncateUtf8Bytes(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) return text;
  let out = '';
  let used = 0;
  for (const ch of text) {
    const len = encoder.encode(ch).length;
    if (used + len > maxBytes) break;
    out += ch;
    used += len;
  }
  return out.trim();
}

/**
 * Convert a human-readable heading title into a safe filename with the given extension.
 * Returns null if nothing valid remains after sanitization.
 */
export function sanitizeTitleToFilename(title: string, ext = '.md'): string | null {
  const safeExt = ext.startsWith('.') ? ext : `.${ext}`;
  let stem = String(title ?? '').trim();
  if (!stem) return null;

  // Avoid duplicating the extension if the heading itself already ends with it
  if (stem.toLowerCase().endsWith(safeExt.toLowerCase())) {
    stem = stem.slice(0, -safeExt.length).trim();
  }

  // Replace filesystem-hostile characters with '-' and collapse runs
  stem = stem
    .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/^[.\-\s]+|[.\-\s]+$/g, '');

  if (!stem) return null;

  // Reserve room for extension and collision suffix like `-99`
  const extBytes = new TextEncoder().encode(safeExt).length;
  stem = truncateUtf8Bytes(stem, Math.max(16, 240 - extBytes));
  stem = stem.replace(/[.\-\s]+$/g, '');
  if (!stem) return null;

  const candidate = `${stem}${safeExt}`;
  const check = validateEntryName(candidate);
  return check.ok ? check.name : null;
}

export type TitleSyncPlan =
  | { kind: 'none' }
  | { kind: 'auto'; targetName: string; h1: string }
  | { kind: 'suggest'; targetName: string; h1: string };

/**
 * Decide whether editing a Markdown document's leading H1 should:
 * - auto-sync the filename (newly auto-created timestamp files or unsaved drafts),
 * - show a lightweight titlebar sync button (existing non-protected Markdown files), or
 * - do nothing (non-markdown, already matching, protected filename, or dismissed for this H1).
 */
export function evaluateTitleFilenameSync(params: {
  format: DocFormat;
  currentTitle: string;
  filePath: string | null;
  autoCreated?: boolean;
  isWelcome?: boolean;
  markdownBody: string;
  dismissedForH1?: string | null;
}): TitleSyncPlan {
  if (params.format !== 'markdown' || params.isWelcome) {
    return { kind: 'none' };
  }

  const h1 = extractLeadingH1Title(params.markdownBody);
  if (!h1) return { kind: 'none' };

  const ext = getFilenameExtension(params.currentTitle, '.md');
  const targetName = sanitizeTitleToFilename(h1, ext);
  if (!targetName) return { kind: 'none' };

  if (targetName === params.currentTitle) {
    return { kind: 'none' };
  }

  // Unsaved draft or freshly auto-created project file -> seamless auto-sync
  if (params.autoCreated || !params.filePath) {
    if (DEFAULT_PLACEHOLDER_TITLES.has(h1.toLowerCase())) {
      return { kind: 'none' };
    }
    return { kind: 'auto', targetName, h1 };
  }

  // Existing disk file: protect well-known repo/project convention filenames
  if (isProtectedDocFilename(params.currentTitle)) {
    return { kind: 'none' };
  }

  // Respect per-tab dismissal for this exact heading value
  if (params.dismissedForH1 && params.dismissedForH1 === h1) {
    return { kind: 'none' };
  }

  return { kind: 'suggest', targetName, h1 };
}
