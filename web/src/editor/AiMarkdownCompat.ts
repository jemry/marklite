import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import katex from 'katex';
import mermaid from 'mermaid';

const STANDARD_HTML_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup',
  'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li',
  'mark', 'ol', 'p', 'pre', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small',
  'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'time', 'tr', 'u', 'ul', 'var', 'wbr'
]);

/**
 * Protect AI prompt / rule pseudo-XML tags (e.g. <rule>, <example>, <instructions>)
 * outside fenced/inline code blocks so ProseMirror never swallows them.
 */
export function protectPseudoXmlTags(md: string): string {
  const lines = md.split('\n');
  let inFence = false;
  const out = lines.map((line) => {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    const parts = line.split(/(`[^`]*`)/g);
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        return part.replace(/<(\/?)([A-Za-z][A-Za-z0-9_:-]*)(\s[^<>]*)?>/g, (full, slash, tagName, attrs) => {
          if (STANDARD_HTML_TAGS.has(tagName.toLowerCase())) return full;
          return `&lt;${slash}${tagName}${attrs || ''}&gt;`;
        });
      })
      .join('');
  });
  return out.join('\n');
}

const ALERT_META: Record<string, { label: string; icon: string }> = {
  note: { label: 'NOTE', icon: 'ℹ️' },
  tip: { label: 'TIP', icon: '💡' },
  important: { label: 'IMPORTANT', icon: '📌' },
  warning: { label: 'WARNING', icon: '⚠️' },
  caution: { label: 'CAUTION', icon: '🛑' }
};

let mmdSeq = 1;

function buildCompatDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];

  doc.descendants((node, pos) => {
    // 1. GitHub Alerts / Obsidian Callouts
    if (node.type.name === 'blockquote') {
      const firstText = (node.firstChild?.textContent || '').trim();
      const m = firstText.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i);
      if (m) {
        const kind = m[1].toLowerCase();
        const meta = ALERT_META[kind];
        if (meta) {
          decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `ml-alert ml-alert-${kind}` }));
          decos.push(
            Decoration.widget(
              pos + 1,
              () => {
                const badge = document.createElement('div');
                badge.className = 'ml-alert-badge';
                badge.contentEditable = 'false';
                badge.textContent = `${meta.icon} ${meta.label}`;
                return badge;
              },
              { side: -1, key: `alert_${pos}_${kind}` }
            )
          );
        }
      }
      return;
    }

    // 2. Code blocks: Language badge + Copy button + Mermaid/KaTeX live preview
    if (node.type.name === 'codeBlock') {
      const lang = String(node.attrs.language || '').toLowerCase();
      const codeText = node.textContent || '';

      // Line numbers: rendered by CSS ::before from this attribute, so nothing enters the editable DOM
      const lineCount = Math.max(1, codeText.split('\n').length);
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: 'ml-has-lines',
          'data-line-numbers': Array.from({ length: lineCount }, (_, i) => String(i + 1)).join('\n'),
          style: `--ml-line-digits:${String(lineCount).length}`
        })
      );

      decos.push(
        Decoration.widget(
          pos + 1,
          () => {
            const bar = document.createElement('div');
            bar.className = 'ml-code-toolbar';
            bar.contentEditable = 'false';
            const span = document.createElement('span');
            span.className = 'ml-code-lang';
            span.textContent = lang || 'text';
            const btn = document.createElement('button');
            btn.className = 'ml-code-copy';
            btn.type = 'button';
            btn.textContent = '复制';
            btn.addEventListener('mousedown', (e) => e.preventDefault());
            btn.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              navigator.clipboard.writeText(codeText);
              btn.textContent = '✓ 已复制';
              window.setTimeout(() => { btn.textContent = '复制'; }, 1400);
            });
            bar.appendChild(span);
            bar.appendChild(btn);
            return bar;
          },
          { side: -1, key: `codebar_${pos}_${lang}_${codeText.length}` }
        )
      );

      if (lang === 'mermaid' && codeText.trim()) {
        const src = codeText.trim();
        decos.push(
          Decoration.widget(
            pos + node.nodeSize,
            () => {
              const box = document.createElement('div');
              box.className = 'ml-rendered-diagram';
              box.contentEditable = 'false';
              box.textContent = 'Mermaid 渲染中...';
              mermaid
                .render(`ml_mmd_${Date.now()}_${mmdSeq++}`, src)
                .then(({ svg }) => { box.innerHTML = svg; })
                .catch(() => { box.textContent = 'Mermaid 语法待完善'; });
              return box;
            },
            { side: 1, key: `mmd_${pos}_${src.length}` }
          )
        );
      } else if ((lang === 'math' || lang === 'latex') && codeText.trim()) {
        const src = codeText.trim();
        decos.push(
          Decoration.widget(
            pos + node.nodeSize,
            () => {
              const box = document.createElement('div');
              box.className = 'ml-rendered-diagram';
              box.contentEditable = 'false';
              box.innerHTML = katex.renderToString(src, { displayMode: true, throwOnError: false });
              return box;
            },
            { side: 1, key: `mathblk_${pos}_${src.length}` }
          )
        );
      }
      return;
    }

    // 3. Standalone $$...$$ math paragraph
    if (node.type.name === 'paragraph') {
      const txt = (node.textContent || '').trim();
      if (txt.startsWith('$$') && txt.endsWith('$$') && txt.length > 4) {
        const expr = txt.slice(2, -2).trim();
        if (expr) {
          decos.push(
            Decoration.widget(
              pos + node.nodeSize,
              () => {
                const box = document.createElement('div');
                box.className = 'ml-rendered-diagram';
                box.contentEditable = 'false';
                box.innerHTML = katex.renderToString(expr, { displayMode: true, throwOnError: false });
                return box;
              },
              { side: 1, key: `mathp_${pos}_${expr.length}` }
            )
          );
        }
      }
    }
  });

  return DecorationSet.create(doc, decos);
}

const compatKey = new PluginKey('aiMarkdownCompat');

export const AiMarkdownCompatExtension = Extension.create({
  name: 'aiMarkdownCompat',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: compatKey,
        state: {
          init: (_, state) => buildCompatDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? buildCompatDecorations(tr.doc) : old)
        },
        props: {
          decorations(state) {
            return compatKey.getState(state);
          }
        }
      })
    ];
  }
});

export function formatShortDirPath(dir: string): string {
  const homeFixed = dir.replace(/^\/Users\/[^/]+/, '~');
  const parts = homeFixed.split('/').filter(Boolean);
  if (parts.length <= 2) return homeFixed;
  return `…/${parts.slice(-2).join('/')}`;
}
