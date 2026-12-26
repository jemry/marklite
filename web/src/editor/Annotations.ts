import { Mark, mergeAttributes } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

export type AnnotationStyle =
  | 'red'
  | 'blue'
  | 'yellow'
  | 'bold'
  | 'underline'
  | 'comment'
  | 'tag'
  | 'explain'
  | 'bookmark';

export interface AnnotationItem {
  id: string;
  style: AnnotationStyle;
  quote: string;
  note?: string;
  tag?: string;
  createdAt: string;
}

const ANN_REGEX = /\n*<!--\s*marklite-annotations:\s*(\{[\s\S]*?\})\s*-->\s*$/;

export const AnnotationMark = Mark.create({
  name: 'annotation',
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      annId: {
        default: null,
        parseHTML: el => el.getAttribute('data-ann-id'),
        renderHTML: attrs => (attrs.annId ? { 'data-ann-id': attrs.annId } : {})
      },
      annStyle: {
        default: 'yellow',
        parseHTML: el => el.getAttribute('data-ann-style'),
        renderHTML: attrs => ({ 'data-ann-style': attrs.annStyle || 'yellow' })
      }
    };
  },

  parseHTML() {
    return [{ tag: 'mark.ml-ann' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes({ class: 'ml-ann' }, HTMLAttributes), 0];
  },

  addStorage() {
    return {
      markdown: {
        // Zero-pollution iron rule: never emit <mark class="ml-ann"> HTML tags into Markdown body!
        serialize: { open: '', close: '', mixable: true },
        parse: {}
      }
    };
  }
});

/**
 * Strip trailing <!-- marklite-annotations: {...} --> from raw Markdown
 * so the editor body stays 100% clean pure Markdown.
 */
export function extractAnnotationsFromMarkdown(raw: string): {
  cleanMarkdown: string;
  items: AnnotationItem[];
} {
  const m = raw.match(ANN_REGEX);
  if (!m) return { cleanMarkdown: raw, items: [] };
  try {
    const parsed = JSON.parse(m[1]);
    const items: AnnotationItem[] = Array.isArray(parsed.items)
      ? parsed.items.filter(
          (it: unknown): it is AnnotationItem =>
            Boolean(it && typeof it === 'object' && typeof (it as AnnotationItem).id === 'string' && typeof (it as AnnotationItem).quote === 'string')
        )
      : [];
    const prefix = raw.slice(0, m.index).replace(/\s+$/, '');
    return {
      cleanMarkdown: prefix ? prefix + '\n' : '',
      items
    };
  } catch {
    return { cleanMarkdown: raw, items: [] };
  }
}

/**
 * Escape `<` and `>` inside JSON string payload using standard RFC 8259 Unicode escapes.
 * In valid JSON, `<` and `>` can only appear inside string literals, so replacing them
 * with `\u003c` and `\u003e` keeps the payload 100% valid JSON while guaranteeing
 * `-->` or `<!--` can NEVER prematurely close the surrounding HTML comment!
 */
export function encodeSafeJsonForHtmlComment(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}

/**
 * Append hidden HTML comment block at bottom of Markdown file (invisible in GitHub/Typora).
 */
export function serializeAnnotationsToMarkdown(cleanMarkdown: string, items: AnnotationItem[]): string {
  const base = cleanMarkdown.replace(ANN_REGEX, '').replace(/\s+$/, '');
  if (!items.length) return base ? base + '\n' : '';
  const payload = encodeSafeJsonForHtmlComment({ version: 1, items });
  return `${base}\n\n<!-- marklite-annotations: ${payload} -->\n`;
}

/**
 * Build a flattened text index of the ProseMirror document so quotes that span across
 * inline marks (e.g. **bold**, `code`, *italic*) or multiple blocks/cells can be located accurately.
 */
export function findQuoteRangeInDoc(
  doc: PMNode,
  quote: string
): { from: number; to: number } | null {
  const needle = quote.trim();
  if (!needle) return null;

  const chars: string[] = [];
  const positions: number[] = [];
  let lastBlockEnd = -1;

  doc.descendants((node, pos) => {
    if (node.isTextblock || node.type.name === 'codeBlock') {
      if (chars.length > 0 && chars[chars.length - 1] !== ' ' && lastBlockEnd !== pos) {
        chars.push(' ');
        positions.push(pos);
      }
      lastBlockEnd = pos + node.nodeSize;
      return true;
    }
    if (node.isText && node.text) {
      for (let i = 0; i < node.text.length; i++) {
        chars.push(node.text[i]);
        positions.push(pos + i);
      }
    }
    return true;
  });

  const fullText = chars.join('');
  const directIdx = fullText.indexOf(needle);
  if (directIdx >= 0) {
    const startPos = positions[directIdx];
    const endPos = positions[directIdx + needle.length - 1] + 1;
    return { from: startPos, to: endPos };
  }

  // Fallback: whitespace-normalized match for multi-line / table cell selections
  const normChars: string[] = [];
  const normStartIdx: number[] = [];
  const normEndIdx: number[] = [];
  let prevWasSpace = false;

  for (let i = 0; i < chars.length; i++) {
    const isSpace = /\s/.test(chars[i]);
    if (isSpace) {
      if (!prevWasSpace && normChars.length > 0) {
        normChars.push(' ');
        normStartIdx.push(i);
        normEndIdx.push(i);
      } else if (prevWasSpace && normEndIdx.length > 0) {
        normEndIdx[normEndIdx.length - 1] = i;
      }
      prevWasSpace = true;
    } else {
      normChars.push(chars[i]);
      normStartIdx.push(i);
      normEndIdx.push(i);
      prevWasSpace = false;
    }
  }

  const normNeedle = needle.replace(/\s+/g, ' ');
  const normHaystack = normChars.join('');
  const normIdx = normHaystack.indexOf(normNeedle);
  if (normIdx >= 0) {
    const firstRaw = normStartIdx[normIdx];
    const lastRaw = normEndIdx[normIdx + normNeedle.length - 1];
    return {
      from: positions[firstRaw],
      to: positions[lastRaw] + 1
    };
  }

  return null;
}

/**
 * Re-apply saved annotations onto ProseMirror document by locating matching quote ranges.
 */
export function restoreAnnotationsInEditor(editor: Editor, items: AnnotationItem[]): void {
  if (!items.length) return;
  const { doc } = editor.state;
  const tr = editor.state.tr;
  const markType = editor.schema.marks.annotation;
  if (!markType) return;

  for (const item of items) {
    if (!item.quote) continue;
    const range = findQuoteRangeInDoc(doc, item.quote);
    if (range && range.to > range.from) {
      tr.addMark(range.from, range.to, markType.create({ annId: item.id, annStyle: item.style }));
    }
  }
  if (tr.docChanged) {
    tr.setMeta('addToHistory', false);
    editor.view.dispatch(tr);
  }
}

/**
 * Accurately remove all annotation marks with a specific `annId` across the entire document.
 */
export function removeAnnotationMarkById(editor: Editor, annId: string): void {
  const { doc } = editor.state;
  const tr = editor.state.tr;
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const mark of node.marks) {
      if (mark.type.name === 'annotation' && mark.attrs.annId === annId) {
        tr.removeMark(pos, pos + node.nodeSize, mark);
      }
    }
  });
  if (tr.docChanged) {
    editor.view.dispatch(tr);
  }
}

/**
 * Check whether the current ProseMirror selection overlaps any existing annotation mark.
 */
export function hasAnnotationInSelection(editor: Editor): boolean {
  const { from, to } = editor.state.selection;
  if (from === to) return false;
  let found = false;
  editor.state.doc.nodesBetween(from, to, (node) => {
    if (found) return false;
    if (node.isText && node.marks.some(m => m.type.name === 'annotation')) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Collect and unset all annotation marks overlapping the current selection, returning removed IDs.
 */
export function clearAnnotationsInSelection(editor: Editor): string[] {
  const { from, to } = editor.state.selection;
  if (from === to) return [];
  const removedIds = new Set<string>();
  const tr = editor.state.tr;

  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    for (const mark of node.marks) {
      if (mark.type.name === 'annotation' && mark.attrs.annId) {
        removedIds.add(String(mark.attrs.annId));
        tr.removeMark(pos, pos + node.nodeSize, mark);
      }
    }
  });

  if (removedIds.size > 0) {
    // Also clean the remainder of any partially selected mark sharing those IDs
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      for (const mark of node.marks) {
        if (mark.type.name === 'annotation' && removedIds.has(String(mark.attrs.annId))) {
          tr.removeMark(pos, pos + node.nodeSize, mark);
        }
      }
    });
    editor.view.dispatch(tr);
  }

  return Array.from(removedIds);
}

export function styleColorHex(style: AnnotationStyle): string {
  switch (style) {
    case 'red': return '#cf2828';
    case 'blue': return '#007AFF';
    case 'yellow': return '#f5b81d';
    case 'comment': return '#ff9500';
    case 'tag': return '#34c759';
    case 'explain': return '#af52de';
    case 'bookmark': return '#007AFF';
    default: return '#86868b';
  }
}

export function styleLabel(style: AnnotationStyle): string {
  const map: Record<AnnotationStyle, string> = {
    red: '标红',
    blue: '标蓝',
    yellow: '高亮',
    bold: '加粗',
    underline: '下划线',
    comment: '评论',
    tag: '标签',
    explain: 'AI 解释',
    bookmark: '书签'
  };
  return map[style] || style;
}

export function buildRevisePrompt(docTitle: string, items: AnnotationItem[]): string {
  const lines: string[] = [
    `请根据以下对文档《${docTitle}》的逐条批注意见进行修订，保留未提及部分的原有结构与风格：`,
    ''
  ];
  items.forEach((it, idx) => {
    const label = styleLabel(it.style);
    const extra = it.note ? ` → 意见/说明：${it.note}` : it.tag ? ` → 标签：#${it.tag}` : '';
    lines.push(`${idx + 1}. [${label}] 原文：「${it.quote}」${extra}`);
  });
  return lines.join('\n');
}
