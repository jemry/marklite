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

    // Split by inline code spans so we don't touch `<code>`
    const parts = line.split(/(`[^`]*`)/g);
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part; // inside inline code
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

/**
 * Non-destructive visual enhancements on rendered ProseMirror DOM:
 * 1. GitHub Alerts / Obsidian Callouts (> [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION])
 * 2. Code block language badge + 1-click Copy button + diff +/- line highlighting
 * 3. Mermaid diagrams & KaTeX math blocks (```mermaid, ```math, $$...$$)
 */
export async function enhanceEditorDOM(root: HTMLElement): Promise<void> {
  // 1. GitHub Alerts / Callouts
  root.querySelectorAll('blockquote').forEach((bq) => {
    bq.classList.remove('ml-alert', 'ml-alert-note', 'ml-alert-tip', 'ml-alert-important', 'ml-alert-warning', 'ml-alert-caution');
    bq.querySelector('.ml-alert-badge')?.remove();
    const firstP = bq.querySelector('p');
    if (!firstP) return;
    const text = (firstP.textContent || '').trim();
    const m = text.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i);
    if (!m) return;
    const kind = m[1].toLowerCase();
    const meta = ALERT_META[kind];
    if (!meta) return;
    bq.classList.add('ml-alert', `ml-alert-${kind}`);
    const badge = document.createElement('div');
    badge.className = 'ml-alert-badge';
    badge.contentEditable = 'false';
    badge.textContent = `${meta.icon} ${meta.label}`;
    bq.insertBefore(badge, bq.firstChild);
  });

  // 2. Clean old rendered widgets before re-applying
  root.querySelectorAll('.ml-rendered-diagram, .ml-code-toolbar').forEach((el) => el.remove());

  // 3. Code blocks: language label + copy button + mermaid/math preview + diff lines
  const codeBlocks = Array.from(root.querySelectorAll('pre > code'));
  let seq = 0;
  for (const code of codeBlocks) {
    const pre = code.parentElement as HTMLElement;
    const cls = code.className || '';
    const langMatch = cls.match(/language-([a-zA-Z0-9_+-]+)/);
    const lang = langMatch ? langMatch[1].toLowerCase() : '';
    const rawText = (code.textContent || '').trim();

    // Floating language + copy toolbar
    const bar = document.createElement('div');
    bar.className = 'ml-code-toolbar';
    bar.contentEditable = 'false';
    bar.innerHTML = `<span class="ml-code-lang">${lang || 'text'}</span><button class="ml-code-copy" type="button">复制</button>`;
    const copyBtn = bar.querySelector<HTMLButtonElement>('.ml-code-copy')!;
    copyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigator.clipboard.writeText(code.textContent || '');
      copyBtn.textContent = '✓ 已复制';
      window.setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
    });
    pre.appendChild(bar);

    // Diff coloring class
    pre.classList.toggle('ml-diff-pre', lang === 'diff');

    // Mermaid live render
    if (lang === 'mermaid' && rawText) {
      try {
        const { svg } = await mermaid.render(`ml_mmd_${Date.now()}_${seq++}`, rawText);
        const box = document.createElement('div');
        box.className = 'ml-rendered-diagram';
        box.contentEditable = 'false';
        box.innerHTML = svg;
        pre.insertAdjacentElement('afterend', box);
      } catch { /* partial mermaid syntax */ }
    } else if ((lang === 'math' || lang === 'latex') && rawText) {
      try {
        const box = document.createElement('div');
        box.className = 'ml-rendered-diagram';
        box.contentEditable = 'false';
        box.innerHTML = katex.renderToString(rawText, { displayMode: true, throwOnError: false });
        pre.insertAdjacentElement('afterend', box);
      } catch { /* ignore */ }
    }
  }

  // 4. Standalone $$...$$ math paragraphs
  root.querySelectorAll('p').forEach((p) => {
    const txt = (p.textContent || '').trim();
    if (txt.startsWith('$$') && txt.endsWith('$$') && txt.length > 4) {
      const expr = txt.slice(2, -2).trim();
      if (!expr) return;
      try {
        const box = document.createElement('div');
        box.className = 'ml-rendered-diagram';
        box.contentEditable = 'false';
        box.innerHTML = katex.renderToString(expr, { displayMode: true, throwOnError: false });
        p.insertAdjacentElement('afterend', box);
      } catch { /* ignore */ }
    }
  });
}

export function formatShortDirPath(dir: string): string {
  const homeFixed = dir.replace(/^\/Users\/[^/]+/, '~');
  const parts = homeFixed.split('/').filter(Boolean);
  if (parts.length <= 2) return homeFixed;
  return `…/${parts.slice(-2).join('/')}`;
}
