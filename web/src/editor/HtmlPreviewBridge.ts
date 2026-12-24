/**
 * Safe HTML sandbox preview bridge:
 * - Injects `<base href="marklite://local-doc/...">` so relative CSS/images/fonts render cleanly
 *   while keeping `<iframe sandbox="allow-scripts">` (opaque null origin, zero bridge privilege).
 * - Relays text selection, right-click coordinates, and relative `.html/.htm` link clicks to host.
 * - Renders non-destructive `<mark class="ml-html-ann">` highlights & scroll-to-quote inside preview.
 */

export interface HtmlPreviewAnnotationPayload {
  id: string;
  style: string;
  quote: string;
}

export interface HtmlPreviewSrcdocOptions {
  baseUrl?: string | null;
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Build a `marklite://local-doc/<dir>/` base URL for a saved local HTML file.
 * Returns null in non-native environments (e.g. browser/Playwright `http://`) or for unsaved drafts.
 */
export function buildLocalHtmlPreviewBaseUrl(
  filePath?: string | null,
  protocol: string = typeof window !== 'undefined' ? window.location.protocol : ''
): string | null {
  if (protocol !== 'marklite:' || !filePath || !filePath.startsWith('/')) return null;
  const lastSlash = filePath.lastIndexOf('/');
  const dir = lastSlash > 0 ? filePath.slice(0, lastSlash) : '';
  const encodedSegments = dir
    .split('/')
    .filter(Boolean)
    .map(seg => encodeURIComponent(seg));
  return encodedSegments.length
    ? `marklite://local-doc/${encodedSegments.join('/')}/`
    : 'marklite://local-doc/';
}

/**
 * Resolve a relative `.html` / `.htm` link clicked inside an HTML preview iframe
 * against the currently opened HTML file's directory.
 * Returns null for external URLs, in-page `#anchors`, non-HTML targets, or invalid inputs.
 */
export function resolveRelativeHtmlLink(currentFilePath: string | null | undefined, rawHref: string): string | null {
  if (!currentFilePath || !currentFilePath.startsWith('/')) return null;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//')) return null;

  const cleanHref = trimmed.split('#')[0].split('?')[0].trim();
  if (!cleanHref) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    decoded = cleanHref;
  }

  const baseDir = currentFilePath.slice(0, Math.max(0, currentFilePath.lastIndexOf('/')));
  const parts = decoded.startsWith('/')
    ? decoded.split('/')
    : [...baseDir.split('/'), ...decoded.split('/')];

  const normalized: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      normalized.pop();
    } else {
      normalized.push(seg);
    }
  }
  const resolved = '/' + normalized.join('/');
  if (!/\.(html|htm)$/i.test(resolved)) return null;
  return resolved;
}

const PREVIEW_STYLE_BLOCK = `<style data-ml-preview-style>
mark.ml-html-ann {
  border-radius: 3px;
  padding: 0 1px;
  color: inherit;
  transition: box-shadow 0.25s ease, background-color 0.25s ease;
}
mark.ml-html-ann[data-ann-style="red"] { background: rgba(255, 59, 48, 0.20); border-bottom: 2px solid rgba(255, 59, 48, 0.72); }
mark.ml-html-ann[data-ann-style="blue"] { background: rgba(0, 122, 255, 0.16); border-bottom: 2px solid rgba(0, 122, 255, 0.68); }
mark.ml-html-ann[data-ann-style="yellow"] { background: rgba(255, 204, 0, 0.36); }
mark.ml-html-ann[data-ann-style="underline"] { background: transparent; text-decoration: underline; text-decoration-color: #007aff; text-underline-offset: 3px; }
mark.ml-html-ann[data-ann-style="comment"] { background: rgba(255, 149, 0, 0.22); border-bottom: 1.5px dashed rgba(255, 149, 0, 0.85); }
mark.ml-html-ann[data-ann-style="tag"] { background: rgba(52, 199, 89, 0.20); border-bottom: 1.5px solid rgba(52, 199, 89, 0.78); }
mark.ml-html-ann[data-ann-style="explain"] { background: rgba(175, 82, 222, 0.18); border-bottom: 1.5px dotted rgba(175, 82, 222, 0.82); }
mark.ml-html-ann[data-ann-style="bookmark"] { background: rgba(90, 200, 250, 0.24); }
mark.ml-html-ann.ml-html-ann-focus {
  box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.45);
}
</style>`;

const PREVIEW_BRIDGE_SCRIPT = `<script data-ml-preview-bridge>(function(){
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, OPTION: 1 };
  function post(msg){ try { parent.postMessage(msg, '*'); } catch(e){} }
  function currentSel(){ return String(window.getSelection() || ''); }

  document.addEventListener('selectionchange', function(){
    post({ __mlHtmlSel: currentSel() });
  });

  document.addEventListener('mousedown', function(e){
    if (e.button === 0) post({ __mlHtmlDismissMenu: true });
  });

  document.addEventListener('contextmenu', function(e){
    e.preventDefault();
    post({ __mlHtmlCtx: { text: currentSel(), clientX: e.clientX, clientY: e.clientY } });
  });

  document.addEventListener('click', function(e){
    var target = e.target;
    while (target && target !== document && target.tagName !== 'A') target = target.parentNode;
    if (!target || target.tagName !== 'A') return;
    var href = target.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#') return;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.indexOf('//') === 0) return;
    if (/\\.(html|htm)([?#].*)?$/i.test(href)) {
      e.preventDefault();
      post({ __mlHtmlNav: href });
    }
  });

  function clearMarks(){
    var marks = document.querySelectorAll('mark.ml-html-ann');
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i];
      var p = m.parentNode;
      if (!p) continue;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      p.removeChild(m);
      p.normalize();
    }
  }

  function buildTextIndex(){
    var root = document.body || document.documentElement;
    if (!root) return { full: '', segs: [] };
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var segs = [];
    var parts = [];
    var offset = 0;
    var node;
    while ((node = walker.nextNode())) {
      var p = node.parentNode;
      var skip = false;
      while (p && p.nodeType === 1) {
        if (SKIP[p.tagName]) { skip = true; break; }
        p = p.parentNode;
      }
      if (skip) continue;
      var val = node.nodeValue || '';
      if (!val) continue;
      segs.push({ node: node, start: offset, end: offset + val.length });
      parts.push(val);
      offset += val.length;
    }
    return { full: parts.join(''), segs: segs };
  }

  function wrapQuote(id, style, quote){
    if (!quote) return false;
    var idx = buildTextIndex();
    var pos = idx.full.indexOf(quote);
    if (pos < 0) return false;
    var endPos = pos + quote.length;
    var hits = [];
    for (var i = 0; i < idx.segs.length; i++) {
      var s = idx.segs[i];
      if (s.end <= pos) continue;
      if (s.start >= endPos) break;
      hits.push({
        node: s.node,
        from: Math.max(0, pos - s.start),
        to: Math.min(s.node.nodeValue.length, endPos - s.start)
      });
    }
    for (var j = hits.length - 1; j >= 0; j--) {
      var h = hits[j];
      if (h.from >= h.to || !h.node.parentNode) continue;
      var target = h.node;
      if (h.to < target.nodeValue.length) target.splitText(h.to);
      if (h.from > 0) target = target.splitText(h.from);
      var mark = document.createElement('mark');
      mark.className = 'ml-html-ann';
      mark.setAttribute('data-ann-id', id);
      mark.setAttribute('data-ann-style', style || 'yellow');
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
    }
    return hits.length > 0;
  }

  function renderAnnotations(items){
    clearMarks();
    if (!Array.isArray(items) || !items.length) return;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || typeof it.quote !== 'string' || !it.quote.trim()) continue;
      wrapQuote(String(it.id || ''), String(it.style || 'yellow'), it.quote.trim());
    }
  }

  function scrollToAnnotation(id, quote){
    var target = null;
    if (id) {
      var marks = document.querySelectorAll('mark.ml-html-ann');
      for (var i = 0; i < marks.length; i++) {
        if (marks[i].getAttribute('data-ann-id') === id) { target = marks[i]; break; }
      }
    }
    if (!target && quote) {
      if (wrapQuote(id || 'temp', 'yellow', quote.trim())) {
        var again = document.querySelectorAll('mark.ml-html-ann');
        for (var j = 0; j < again.length; j++) {
          if (again[j].getAttribute('data-ann-id') === (id || 'temp')) { target = again[j]; break; }
        }
      }
    }
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('ml-html-ann-focus');
    setTimeout(function(){ target.classList.remove('ml-html-ann-focus'); }, 1600);
  }

  window.addEventListener('message', function(e){
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (Array.isArray(d.__mlHtmlRenderAnns)) {
      renderAnnotations(d.__mlHtmlRenderAnns);
    } else if (d.__mlHtmlScrollToAnn && typeof d.__mlHtmlScrollToAnn === 'object') {
      scrollToAnnotation(d.__mlHtmlScrollToAnn.id || '', d.__mlHtmlScrollToAnn.quote || '');
    }
  });

  post({ __mlHtmlReady: true });
})();<` + `/script>`;

/**
 * Assemble the final `srcdoc` HTML string for sandboxed HTML preview.
 */
export function buildHtmlPreviewSrcdoc(htmlContent: string, options: HtmlPreviewSrcdocOptions = {}): string {
  let doc = htmlContent;
  const baseUrl = options.baseUrl;
  if (baseUrl && !/<base\b/i.test(doc)) {
    const baseTag = `<base href="${escapeHtmlAttr(baseUrl)}">`;
    if (/<head\b[^>]*>/i.test(doc)) {
      doc = doc.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}`);
    } else if (/<html\b[^>]*>/i.test(doc)) {
      doc = doc.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${baseTag}</head>`);
    } else {
      doc = `${baseTag}${doc}`;
    }
  }
  return doc + PREVIEW_STYLE_BLOCK + PREVIEW_BRIDGE_SCRIPT;
}
