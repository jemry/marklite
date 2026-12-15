import { Extension } from '@tiptap/core';
import type { Fragment, Node as PMNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * Extract clean human-readable plain text from a single table cell (th / td).
 * Joins internal paragraphs/lines with spaces (or single newline for code blocks) without any HTML tags.
 */
function extractCellPlainText(cell: PMNode): string {
  const parts: string[] = [];
  cell.forEach((child) => {
    const text = serializeNodeToPlainText(child).trim();
    if (text) parts.push(text);
  });
  return parts.join(' ').replace(/\s*\n+\s*/g, ' ').trim();
}

/**
 * Extract rows of cell strings from a `table` or `tableRow` node.
 */
function extractTableMatrix(node: PMNode): string[][] {
  const rows: string[][] = [];
  if (node.type.name === 'table') {
    node.forEach((row) => {
      if (row.type.name === 'tableRow') {
        const cells: string[] = [];
        row.forEach((cell) => {
          cells.push(extractCellPlainText(cell));
        });
        rows.push(cells);
      }
    });
  } else if (node.type.name === 'tableRow') {
    const cells: string[] = [];
    node.forEach((cell) => {
      cells.push(extractCellPlainText(cell));
    });
    rows.push(cells);
  }
  return rows;
}

/**
 * Format an extracted table matrix into clean plain text:
 * - Single selected cell -> pure cell text without trailing tabs/newlines
 * - Multi-cell / multi-row -> standard TSV (`\t` between columns, `\n` between rows) like macOS Numbers / Typora
 */
function formatTableMatrixAsPlainText(rows: string[][]): string {
  if (rows.length === 0) return '';
  if (rows.length === 1 && rows[0].length === 1) {
    return rows[0][0];
  }
  return rows.map((r) => r.join('\t')).join('\n');
}

/**
 * Format an extracted table matrix into clean GFM Pipe Table Markdown (never raw `<table>` HTML!),
 * even when the user only selected body rows without a `<th>` header row.
 */
function formatTableMatrixAsMarkdown(rows: string[][]): string {
  if (rows.length === 0) return '';
  if (rows.length === 1 && rows[0].length === 1) {
    return rows[0][0];
  }
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const normalized = rows.map((r) => {
    const padded = r.slice();
    while (padded.length < colCount) padded.push('');
    return padded.map((c) => c.replace(/\|/g, '\\|'));
  });
  const lines: string[] = [];
  lines.push(`| ${normalized[0].join(' | ')} |`);
  lines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
  for (let i = 1; i < normalized.length; i++) {
    lines.push(`| ${normalized[i].join(' | ')} |`);
  }
  return lines.join('\n');
}

/**
 * Serialize a single ProseMirror AST node into clean plain text (zero HTML tags, zero Markdown delimiter noise).
 */
export function serializeNodeToPlainText(node: PMNode): string {
  const typeName = node.type.name;

  if (node.isText) {
    return node.text || '';
  }

  if (typeName === 'hardBreak') {
    return '\n';
  }

  if (typeName === 'image') {
    return '';
  }

  if (typeName === 'horizontalRule') {
    return '---';
  }

  if (typeName === 'table' || typeName === 'tableRow') {
    return formatTableMatrixAsPlainText(extractTableMatrix(node));
  }

  if (typeName === 'tableCell' || typeName === 'tableHeader') {
    return extractCellPlainText(node);
  }

  if (typeName === 'codeBlock') {
    return node.textContent;
  }

  if (typeName === 'bulletList' || typeName === 'orderedList' || typeName === 'taskList') {
    const items: string[] = [];
    let index = Number(node.attrs?.start ?? 1);
    node.forEach((item) => {
      const itemText = serializeFragmentToPlainText(item.content).trim();
      if (typeName === 'orderedList') {
        items.push(`${index}. ${itemText}`);
        index++;
      } else if (item.type.name === 'taskItem') {
        const prefix = item.attrs?.checked ? '[x] ' : '[ ] ';
        items.push(`${prefix}${itemText}`);
      } else {
        items.push(`• ${itemText}`);
      }
    });
    return items.join('\n');
  }

  if (node.isInline) {
    return node.textContent;
  }

  // Generic block node (paragraph, heading, blockquote, listItem, taskItem, etc.)
  return serializeFragmentToPlainText(node.content);
}

/**
 * Serialize any ProseMirror Fragment into clean human-readable plain text.
 * Guarantees 0 HTML tag leakage (`<table>`, `<tr>`, `<td>`, `<p>`, `<mark>`, `<span>` can never appear unless literal user text).
 */
export function serializeFragmentToPlainText(fragment: Fragment): string {
  const blocks: string[] = [];
  let inlineBuffer = '';

  const flushInline = () => {
    if (inlineBuffer) {
      blocks.push(inlineBuffer);
      inlineBuffer = '';
    }
  };

  fragment.forEach((child) => {
    if (child.isInline || child.isText) {
      inlineBuffer += serializeNodeToPlainText(child);
    } else {
      flushInline();
      const blockText = serializeNodeToPlainText(child);
      blocks.push(blockText);
    }
  });
  flushInline();

  return blocks.join('\n');
}

/**
 * Serialize a ProseMirror selection Slice into clean plain text for `⌘C` (`text/plain`).
 */
export function serializeSliceToPlainText(slice: Slice): string {
  return serializeFragmentToPlainText(slice.content);
}

/**
 * Serialize a ProseMirror selection Slice into clean Markdown (turning partial table selections into GFM pipe tables instead of `<table>` HTML).
 */
export function serializeSliceToCleanMarkdown(
  slice: Slice,
  fallbackSerializer?: (content: Fragment) => string
): string {
  const topNodes: PMNode[] = [];
  slice.content.forEach((n) => topNodes.push(n));

  // If slice contains partial/full tables, serialize tables cleanly to GFM pipe syntax so `<table>` HTML never leaks
  const hasTable = topNodes.some(
    (n) =>
      n.type.name === 'table' ||
      n.type.name === 'tableRow' ||
      n.type.name === 'tableCell' ||
      n.type.name === 'tableHeader'
  );

  if (hasTable) {
    const parts = topNodes.map((n) => {
      if (n.type.name === 'table' || n.type.name === 'tableRow') {
        return formatTableMatrixAsMarkdown(extractTableMatrix(n));
      }
      if (n.type.name === 'tableCell' || n.type.name === 'tableHeader') {
        return extractCellPlainText(n);
      }
      return fallbackSerializer ? serializeSingleNodeMarkdown(n, fallbackSerializer, slice) : serializeNodeToPlainText(n);
    });
    return parts.filter(Boolean).join('\n\n');
  }

  if (fallbackSerializer) {
    const raw = fallbackSerializer(slice.content);
    // Safety net: if tiptap-markdown still emitted `<table...>` HTML fallback, strip to clean plain/pipe text
    if (!/<table[\s>]/i.test(raw)) {
      return raw;
    }
  }
  return serializeFragmentToPlainText(slice.content);
}

function serializeSingleNodeMarkdown(
  node: PMNode,
  fallbackSerializer: (content: Fragment) => string,
  slice: Slice
): string {
  try {
    const frag = (slice.content.constructor as unknown as { from: (n: PMNode) => Fragment }).from(node);
    const out = fallbackSerializer(frag);
    if (!/<table[\s>]/i.test(out)) return out;
  } catch {
    // ignore and fall back
  }
  return serializeNodeToPlainText(node);
}

/**
 * TipTap Extension installing a clean macOS-native `clipboardTextSerializer` so `⌘C` always copies pure text
 * (and TSV for multi-cell tables) while keeping rich HTML on `text/html` for rich-editor paste targets.
 */
export const CleanClipboardExtension = Extension.create({
  name: 'cleanClipboard',
  priority: 1000,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('markliteCleanClipboard'),
        props: {
          clipboardTextSerializer: (slice: Slice) => serializeSliceToPlainText(slice)
        }
      })
    ];
  }
});
