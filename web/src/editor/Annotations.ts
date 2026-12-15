import { Mark, mergeAttributes } from '@tiptap/core';
import type { Editor } from '@tiptap/core';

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
    const items: AnnotationItem[] = Array.isArray(parsed.items) ? parsed.items : [];
    return {
      cleanMarkdown: raw.slice(0, m.index).replace(/\s+$/, '') + '\n',
      items
    };
  } catch {
    return { cleanMarkdown: raw, items: [] };
  }
}

/**
 * Append hidden HTML comment block at bottom of Markdown file (invisible in GitHub/Typora).
 */
export function serializeAnnotationsToMarkdown(cleanMarkdown: string, items: AnnotationItem[]): string {
  const base = cleanMarkdown.replace(ANN_REGEX, '').replace(/\s+$/, '');
  if (!items.length) return base + '\n';
  const payload = JSON.stringify({ version: 1, items });
  return `${base}\n\n<!-- marklite-annotations: ${payload} -->\n`;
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
    let found = false;
    doc.descendants((node, pos) => {
      if (found || !node.isText || !node.text) return;
      const idx = node.text.indexOf(item.quote);
      if (idx >= 0) {
        const from = pos + idx;
        const to = from + item.quote.length;
        tr.addMark(from, to, markType.create({ annId: item.id, annStyle: item.style }));
        found = true;
      }
    });
  }
  if (tr.docChanged) {
    tr.setMeta('addToHistory', false);
    editor.view.dispatch(tr);
  }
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
