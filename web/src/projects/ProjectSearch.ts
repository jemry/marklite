// Project-wide full-text search (P2): pure matching, preview & grouping helpers, plus FS change filtering.
// The native layer does the real scan off the main thread; findMatchesInText mirrors it for the browser fallback.
import { IGNORED_DIR_NAMES, relativeToRoot } from './ProjectWorkspace';

export const SEARCH_LIMITS = { maxMatches: 500, maxFiles: 200, maxFileBytes: 2 * 1024 * 1024 } as const;

/** One match as returned by `searchProject`; column/length are UTF-16 code units (JS string indices). */
export interface SearchHit {
  path: string;
  line: number;
  column: number;
  length: number;
  occurrence: number;
  text: string;
}

export interface TextMatch {
  line: number;
  column: number;
  length: number;
  occurrence: number;
  lineText: string;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findMatchesInText(text: string, query: string, caseSensitive: boolean): TextMatch[] {
  if (!query) return [];
  const re = new RegExp(escapeRegExp(query), caseSensitive ? 'gu' : 'giu');
  const out: TextMatch[] = [];
  let occurrence = 0;
  text.split('\n').forEach((raw, idx) => {
    const lineText = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    re.lastIndex = 0;
    for (let m = re.exec(lineText); m; m = re.exec(lineText)) {
      out.push({ line: idx + 1, column: m.index, length: m[0].length, occurrence: occurrence++, lineText });
    }
  });
  return out;
}

/** Absolute offset of (1-based line, 0-based column) in `text`; clamps to the end of the text. */
export function offsetOfLineColumn(text: string, line: number, column: number): number {
  let offset = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf('\n', offset);
    if (nl < 0) return text.length;
    offset = nl + 1;
  }
  return Math.min(text.length, offset + column);
}

export interface Preview {
  before: string;
  match: string;
  after: string;
  leadingEllipsis: boolean;
  trailingEllipsis: boolean;
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Snippet around the match, at most `maxLen` UTF-16 units, never splitting a surrogate pair. */
export function buildPreview(lineText: string, column: number, length: number, maxLen = 120): Preview {
  const lead = lineText.length - lineText.trimStart().length;
  let start = Math.min(lead, column);
  let end = lineText.length;
  const matchEnd = column + length;
  if (end - start > maxLen) {
    const room = Math.max(0, maxLen - length);
    start = Math.max(start, column - Math.floor(room / 3));
    end = Math.min(lineText.length, start + maxLen);
    if (end < matchEnd) end = matchEnd;
  }
  if (start > 0 && isLowSurrogate(lineText.charCodeAt(start))) start -= 1;
  if (end < lineText.length && isHighSurrogate(lineText.charCodeAt(end - 1))) end -= 1;
  return {
    before: lineText.slice(start, column),
    match: lineText.slice(column, matchEnd),
    after: lineText.slice(matchEnd, end),
    leadingEllipsis: start > lead,
    trailingEllipsis: end < lineText.length
  };
}

export interface SearchGroup {
  path: string;
  relPath: string;
  hits: SearchHit[];
}

export function groupSearchHits(hits: SearchHit[], root: string): SearchGroup[] {
  const map = new Map<string, SearchHit[]>();
  for (const h of hits) {
    const list = map.get(h.path) ?? [];
    list.push(h);
    map.set(h.path, list);
  }
  return [...map.entries()]
    .map(([path, list]) => ({
      path,
      relPath: relativeToRoot(root, path) ?? path,
      hits: [...list].sort((a, b) => a.line - b.line || a.column - b.column)
    }))
    .sort((a, b) => a.relPath.localeCompare(b.relPath, undefined, { numeric: true }));
}

/**
 * An FSEvents change matters unless it is under an ignored or hidden directory.
 * `relPath` is relative to the watched project root (the native watcher resolves symlinks such as /tmp -> /private/tmp).
 */
export function isRelevantFsChange(relPath: string): boolean {
  const rel = relPath.replace(/^\/+|\/+$/g, '');
  if (!rel) return true;
  return !rel.split('/').some(seg => seg === '..' || seg.startsWith('.') || IGNORED_DIR_NAMES.has(seg));
}
