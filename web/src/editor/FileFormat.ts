export type DocFormat = 'markdown' | 'json' | 'code' | 'text' | 'html' | 'chm' | 'unsupported';

const MD_EXTS = new Set(['md', 'markdown', 'mdx', 'mdown', 'mkd']);
const JSON_EXTS = new Set(['json', 'jsonc']);
const TEXT_EXTS = new Set(['txt', 'log', 'csv', 'tsv', 'ini', 'conf']);
const HTML_EXTS = new Set(['html', 'htm', 'xhtml']);
/** Compiled help books: opened in a read-only viewer, never edited or searched as text. */
const CHM_EXTS = new Set(['chm']);

const CODE_LANG_BY_EXT: Record<string, { lang: string; badge: string }> = {
  js: { lang: 'javascript', badge: 'JS' },
  mjs: { lang: 'javascript', badge: 'JS' },
  cjs: { lang: 'javascript', badge: 'JS' },
  jsx: { lang: 'javascript', badge: 'JSX' },
  ts: { lang: 'typescript', badge: 'TS' },
  tsx: { lang: 'typescript', badge: 'TSX' },
  yaml: { lang: 'yaml', badge: 'YAML' },
  yml: { lang: 'yaml', badge: 'YAML' },
  xml: { lang: 'xml', badge: 'XML' },
  css: { lang: 'css', badge: 'CSS' },
  scss: { lang: 'scss', badge: 'SCSS' },
  sh: { lang: 'bash', badge: 'SH' },
  bash: { lang: 'bash', badge: 'SH' },
  zsh: { lang: 'bash', badge: 'SH' },
  py: { lang: 'python', badge: 'PY' },
  sql: { lang: 'sql', badge: 'SQL' },
  java: { lang: 'java', badge: 'JAVA' },
  swift: { lang: 'swift', badge: 'SWIFT' },
  go: { lang: 'go', badge: 'GO' },
  rs: { lang: 'rust', badge: 'RS' },
  toml: { lang: 'ini', badge: 'TOML' }
};

export function extractExtension(nameOrPath: string | null | undefined): string {
  if (!nameOrPath) return '';
  const base = nameOrPath.split(/[\\/]/).pop() || '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
  return base.slice(dotIdx + 1).toLowerCase();
}

export function detectDocFormat(nameOrPath: string | null | undefined): DocFormat {
  const ext = extractExtension(nameOrPath);
  if (!ext) return 'markdown';
  if (MD_EXTS.has(ext)) return 'markdown';
  if (JSON_EXTS.has(ext)) return 'json';
  if (ext in CODE_LANG_BY_EXT) return 'code';
  if (TEXT_EXTS.has(ext)) return 'text';
  if (HTML_EXTS.has(ext)) return 'html';
  if (CHM_EXTS.has(ext)) return 'chm';
  return 'unsupported';
}

export function detectCodeLanguage(nameOrPath: string | null | undefined): { lang: string; badge: string } {
  const ext = extractExtension(nameOrPath);
  if (JSON_EXTS.has(ext)) return { lang: 'json', badge: 'JSON' };
  if (HTML_EXTS.has(ext)) return { lang: 'xml', badge: 'HTML' };
  return CODE_LANG_BY_EXT[ext] || { lang: 'plaintext', badge: ext ? ext.toUpperCase() : 'CODE' };
}

/** Every extension MarkLite can edit; passed to the native project search as its whitelist. */
export function editableExtensions(): string[] {
  return [...MD_EXTS, ...JSON_EXTS, ...Object.keys(CODE_LANG_BY_EXT), ...TEXT_EXTS, ...HTML_EXTS];
}

export function isEditableFileEntry(fileName: string): boolean {
  const ext = extractExtension(fileName);
  return (
    MD_EXTS.has(ext) ||
    JSON_EXTS.has(ext) ||
    ext in CODE_LANG_BY_EXT ||
    TEXT_EXTS.has(ext) ||
    HTML_EXTS.has(ext)
  );
}

/** Files that open in MarkLite at all: the editable ones plus those that only have a viewer. */
export function isOpenableFileEntry(fileName: string): boolean {
  return isEditableFileEntry(fileName) || CHM_EXTS.has(extractExtension(fileName));
}

/**
 * Zero-pollution rule:
 * Only Markdown files may optionally store trailing <!-- marklite-annotations --> comments.
 * JSON, Code, TXT, and HTML files MUST always store annotations in external sidecar files
 * so their raw syntax and content remain 100% untouched.
 */
export function supportsInlineAnnotationComment(format: DocFormat): boolean {
  return format === 'markdown';
}

export function defaultExtensionForFormat(format: DocFormat): string {
  if (format === 'json') return 'json';
  if (format === 'code') return 'js';
  if (format === 'text') return 'txt';
  if (format === 'html') return 'html';
  if (format === 'chm') return 'chm';
  return 'md';
}

/** Formats shown by a viewer instead of an editor: read-only, never written back to disk. */
export function isViewOnlyFormat(format: DocFormat): boolean {
  return format === 'chm';
}

export function formatBadgeMeta(
  format: DocFormat,
  nameOrPath?: string | null
): { icon: string; badge: string; modeLabel: string } {
  switch (format) {
    case 'json':
      return { icon: '{}', badge: 'JSON', modeLabel: 'JSON 编辑模式' };
    case 'code': {
      const info = detectCodeLanguage(nameOrPath);
      return { icon: '</>', badge: info.badge, modeLabel: `${info.badge} 代码模式` };
    }
    case 'text':
      return { icon: '📄', badge: 'TXT', modeLabel: '纯文本编辑模式' };
    case 'html':
      return { icon: '🌐', badge: 'HTML', modeLabel: 'HTML 沙箱预览' };
    case 'chm':
      return { icon: '📚', badge: 'CHM', modeLabel: 'CHM 帮助文档（只读）' };
    default:
      return { icon: '📝', badge: 'MD', modeLabel: '所见即所得' };
  }
}

export interface TextSelectionStats {
  nonSpaceChars: number;
  totalChars: number;
  lines: number;
}

/**
 * Compute accurate word/character/line count for full document or selected snippet
 * (uses code-point iteration so surrogate-pair emojis/CJK extensions count as 1 character).
 */
export function computeTextStats(raw: string): TextSelectionStats {
  if (!raw) {
    return { nonSpaceChars: 0, totalChars: 0, lines: 1 };
  }
  const totalChars = Array.from(raw).length;
  const nonSpaceChars = Array.from(raw.replace(/\s+/g, '')).length;
  const lines = Math.max(1, raw.split(/\r?\n/).length);
  return { nonSpaceChars, totalChars, lines };
}

export interface JsonValidationResult {
  valid: boolean;
  summary?: string;
  error?: string;
  line?: number;
  column?: number;
}

export function validateJsonContent(raw: string): JsonValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'JSON 内容为空',
      line: 1,
      column: 1
    };
  }

  try {
    const parsed = JSON.parse(raw);
    let summary = 'JSON 语法有效';
    if (Array.isArray(parsed)) {
      summary = `JSON 有效 · 数组 (${parsed.length} 项)`;
    } else if (parsed !== null && typeof parsed === 'object') {
      summary = `JSON 有效 · 对象 (${Object.keys(parsed).length} 个键)`;
    } else {
      summary = `JSON 有效 · ${typeof parsed}`;
    }
    return { valid: true, summary };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const posMatch = msg.match(/position\s+(\d+)/i);
    if (posMatch) {
      const offset = Math.min(raw.length, Math.max(0, Number(posMatch[1])));
      const before = raw.slice(0, offset);
      const lines = before.split('\n');
      const line = lines.length;
      const column = (lines[lines.length - 1]?.length || 0) + 1;
      return {
        valid: false,
        error: `第 ${line} 行第 ${column} 列语法错误：${msg}`,
        line,
        column
      };
    }
    const lineColMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lineColMatch) {
      const line = Number(lineColMatch[1]);
      const column = Number(lineColMatch[2]);
      return {
        valid: false,
        error: `第 ${line} 行第 ${column} 列语法错误：${msg}`,
        line,
        column
      };
    }
    return { valid: false, error: `语法错误：${msg}` };
  }
}

export function formatJsonContent(
  raw: string,
  indent = 2
): { ok: true; output: string } | { ok: false; error: string } {
  const check = validateJsonContent(raw);
  if (!check.valid) {
    return { ok: false, error: check.error || 'JSON 语法无效' };
  }
  const parsed = JSON.parse(raw);
  const formatted = indent > 0 ? JSON.stringify(parsed, null, indent) + '\n' : JSON.stringify(parsed);
  return { ok: true, output: formatted };
}
