/**
 * Safe HTML sandbox preview bridge:
 * - Injects `<base href="marklite://local-doc/...">` so relative CSS/images/fonts render cleanly
 *   while keeping `<iframe sandbox="allow-scripts">` (opaque null origin, zero bridge privilege).
 * - Relays text selection, selection-end rect (for the selection toolbar), right-click coordinates,
 *   and relative `.html/.htm` link clicks to host.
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
  const trimmed = rawHref.trim().replace(/\\/g, '/');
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
  decoded = decoded.replace(/\\/g, '/');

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

const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'; object-src 'none';">`;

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
  var BLOCK_TAGS = {
    ADDRESS: 1, ARTICLE: 1, ASIDE: 1, BLOCKQUOTE: 1, BR: 1, DD: 1, DETAILS: 1,
    DIALOG: 1, DIV: 1, DL: 1, DT: 1, FIELDSET: 1, FIGCAPTION: 1, FIGURE: 1,
    FOOTER: 1, FORM: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1,
    HEADER: 1, HGROUP: 1, HR: 1, LI: 1, MAIN: 1, NAV: 1, OL: 1, P: 1,
    PRE: 1, SECTION: 1, SUMMARY: 1, TABLE: 1, TBODY: 1, TD: 1, TFOOT: 1,
    TH: 1, THEAD: 1, TR: 1, UL: 1
  };
  var WS_RE = /[\\s\\u00a0]/;
  function post(msg){ try { parent.postMessage(msg, '*'); } catch(e){} }
  function currentSel(){ return String(window.getSelection() || ''); }

  document.addEventListener('selectionchange', function(){
    post({ __mlHtmlSel: currentSel() });
  });

  document.addEventListener('mousedown', function(e){
    if (e.button === 0) post({ __mlHtmlDismissMenu: true });
  });

  function isBackwardSel(sel){
    if (!sel || !sel.anchorNode || !sel.focusNode) return false;
    if (sel.anchorNode === sel.focusNode) return sel.focusOffset < sel.anchorOffset;
    return Boolean(sel.anchorNode.compareDocumentPosition(sel.focusNode) & Node.DOCUMENT_POSITION_PRECEDING);
  }

  function measureSelRect(fallbackEvent){
    try {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed) {
        var backward = isBackwardSel(sel);
        var rects = sel.getRangeAt(0).getClientRects();
        if (backward) {
          for (var j = 0; j < rects.length; j++) {
            var rf = rects[j];
            if (rf && (rf.width > 0 || rf.height > 0)) {
              return { left: rf.left, right: rf.right, top: rf.top, bottom: rf.bottom, anchorX: rf.left };
            }
          }
        } else {
          for (var i = rects.length - 1; i >= 0; i--) {
            var rc = rects[i];
            if (rc && (rc.width > 0 || rc.height > 0)) {
              return { left: rc.left, right: rc.right, top: rc.top, bottom: rc.bottom, anchorX: rc.right };
            }
          }
        }
      }
    } catch (err) { /* keep the mouse-point fallback */ }
    if (fallbackEvent) {
      return {
        left: fallbackEvent.clientX,
        right: fallbackEvent.clientX,
        top: fallbackEvent.clientY - 20,
        bottom: fallbackEvent.clientY + 2,
        anchorX: fallbackEvent.clientX
      };
    }
    return null;
  }

  // 划词结束：上报选区松手端所在行的矩形（iframe 视口坐标，含方向锚点），宿主换算后弹出快捷工具条
  document.addEventListener('mouseup', function(e){
    if (e.button !== 0) return;
    var text = currentSel();
    if (!text || !text.trim()) return;
    var r = measureSelRect(e);
    if (r) post({ __mlHtmlSelEnd: { text: text, rect: r } });
  });

  // 滚动同步：捕获页面及局部滚动容器 scroll，按帧上报最新选区矩形
  var scrollRaf = 0;
  window.addEventListener('scroll', function(){
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(function(){
      scrollRaf = 0;
      var text = currentSel();
      if (!text || !text.trim()) {
        post({ __mlHtmlScroll: { text: '', rect: null } });
      } else {
        post({ __mlHtmlScroll: { text: text, rect: measureSelRect(null) } });
      }
    });
  }, true);

  document.addEventListener('contextmenu', function(e){
    e.preventDefault();
    post({ __mlHtmlCtx: { text: currentSel(), clientX: e.clientX, clientY: e.clientY } });
  });

  document.addEventListener('click', function(e){
    if (!e.isTrusted) return;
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

  function nearestBlock(el, fallback){
    while (el && el.nodeType === 1) {
      if (BLOCK_TAGS[el.tagName]) return el;
      el = el.parentNode;
    }
    return fallback;
  }

  function buildTextIndex(){
    var root = document.body || document.documentElement;
    if (!root) return { full: '', segs: [], norm: '', normStart: [], normEnd: [] };
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    var segs = [];
    var parts = [];
    var offset = 0;
    var normParts = [];
    var normStart = [];
    var normEnd = [];
    var lastWasSpace = true;
    var pendingSep = false;
    var lastBlock = null;
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 1) {
        if (BLOCK_TAGS[node.tagName]) pendingSep = true;
        continue;
      }
      var p = node.parentNode;
      var skip = false;
      var isMarked = false;
      while (p && p.nodeType === 1) {
        if (SKIP[p.tagName]) { skip = true; break; }
        if (p.tagName === 'MARK' && p.classList && p.classList.contains('ml-html-ann')) isMarked = true;
        p = p.parentNode;
      }
      if (skip) continue;
      var val = node.nodeValue || '';
      if (!val) continue;
      var curBlock = nearestBlock(node.parentNode, root);
      if (lastBlock && curBlock !== lastBlock) pendingSep = true;
      lastBlock = curBlock;
      if (pendingSep && !lastWasSpace) {
        normParts.push(' ');
        normStart.push(-1);
        normEnd.push(-1);
        lastWasSpace = true;
      }
      pendingSep = false;
      segs.push({ node: node, start: offset, end: offset + val.length, marked: isMarked });
      parts.push(val);
      for (var k = 0; k < val.length; k++) {
        var ch = val.charAt(k);
        var rawPos = offset + k;
        if (WS_RE.test(ch)) {
          if (!lastWasSpace) {
            normParts.push(' ');
            normStart.push(rawPos);
            normEnd.push(rawPos + 1);
            lastWasSpace = true;
          } else if (normEnd.length && normEnd[normEnd.length - 1] >= 0) {
            normEnd[normEnd.length - 1] = rawPos + 1;
          }
        } else {
          normParts.push(ch);
          normStart.push(rawPos);
          normEnd.push(rawPos + 1);
          lastWasSpace = false;
        }
      }
      offset += val.length;
    }
    return {
      full: parts.join(''),
      segs: segs,
      norm: normParts.join(''),
      normStart: normStart,
      normEnd: normEnd
    };
  }

  function collectHits(segs, startPos, endPos){
    var hits = [];
    var overlapsMarked = false;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.end <= startPos) continue;
      if (s.start >= endPos) break;
      if (s.marked) { overlapsMarked = true; break; }
      hits.push({
        node: s.node,
        from: Math.max(0, startPos - s.start),
        to: Math.min(s.node.nodeValue.length, endPos - s.start)
      });
    }
    if (overlapsMarked) return null;
    return hits;
  }

  function findQuoteHits(idx, quote){
    var searchFrom = 0;
    while (searchFrom <= idx.full.length - quote.length) {
      var pos = idx.full.indexOf(quote, searchFrom);
      if (pos < 0) break;
      var exactHits = collectHits(idx.segs, pos, pos + quote.length);
      if (exactHits && exactHits.length > 0) return exactHits;
      searchFrom = pos + 1;
    }
    var normQuote = quote.replace(/[\\s\\u00a0]+/g, ' ').trim();
    if (!normQuote) return null;
    var normFrom = 0;
    while (normFrom <= idx.norm.length - normQuote.length) {
      var nPos = idx.norm.indexOf(normQuote, normFrom);
      if (nPos < 0) break;
      var nEnd = nPos + normQuote.length;
      var rawStart = -1;
      var rawEnd = -1;
      for (var i = nPos; i < nEnd; i++) {
        if (idx.normStart[i] >= 0) { rawStart = idx.normStart[i]; break; }
      }
      for (var j = nEnd - 1; j >= nPos; j--) {
        if (idx.normEnd[j] >= 0) { rawEnd = idx.normEnd[j]; break; }
      }
      if (rawStart >= 0 && rawEnd > rawStart) {
        var normHits = collectHits(idx.segs, rawStart, rawEnd);
        if (normHits && normHits.length > 0) return normHits;
      }
      normFrom = nPos + 1;
    }
    return null;
  }

  function wrapQuote(id, style, quote){
    if (!quote) return false;
    var idx = buildTextIndex();
    var hits = findQuoteHits(idx, quote);
    if (!hits || !hits.length) return false;
    var wrapped = 0;
    for (var j = hits.length - 1; j >= 0; j--) {
      var h = hits[j];
      if (h.from >= h.to || !h.node.parentNode) continue;
      if (hits.length > 1 && h.node.parentNode === document.body && !h.node.nodeValue.slice(h.from, h.to).trim()) continue;
      var target = h.node;
      if (h.to < target.nodeValue.length) target.splitText(h.to);
      if (h.from > 0) target = target.splitText(h.from);
      var mark = document.createElement('mark');
      mark.className = 'ml-html-ann';
      mark.setAttribute('data-ann-id', id);
      mark.setAttribute('data-ann-style', style || 'yellow');
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
      wrapped++;
    }
    return wrapped > 0;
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

  function scrollToAnnotation(id, quote, style){
    var target = null;
    if (id) {
      var marks = document.querySelectorAll('mark.ml-html-ann');
      for (var i = 0; i < marks.length; i++) {
        if (marks[i].getAttribute('data-ann-id') === id) { target = marks[i]; break; }
      }
    }
    if (!target && quote) {
      if (wrapQuote(id || 'temp', style || 'yellow', quote.trim())) {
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
      scrollToAnnotation(
        d.__mlHtmlScrollToAnn.id || '',
        d.__mlHtmlScrollToAnn.quote || '',
        d.__mlHtmlScrollToAnn.style || 'yellow'
      );
    }
  });

  post({ __mlHtmlReady: true });
})();<` + `/script>`;

function insertBeforeLastCloseTag(html: string, tagName: string, snippet: string): string | null {
  const re = new RegExp(`</${tagName}\\s*>`, 'gi');
  let match: RegExpExecArray | null;
  let lastIndex = -1;
  while ((match = re.exec(html)) !== null) {
    lastIndex = match.index;
  }
  if (lastIndex < 0) return null;
  return html.slice(0, lastIndex) + snippet + html.slice(lastIndex);
}

/**
 * Assemble the final `srcdoc` HTML string for sandboxed HTML preview.
 */
export function buildHtmlPreviewSrcdoc(htmlContent: string, options: HtmlPreviewSrcdocOptions = {}): string {
  let doc = htmlContent;
  const baseUrl = options.baseUrl;
  const baseTag = baseUrl && !/<base\b/i.test(doc) ? `<base href="${escapeHtmlAttr(baseUrl)}">` : '';
  const headPrefix = `${PREVIEW_CSP_META}${baseTag}`;

  const headOpenMatch = /<head\b[^>]*>/i.exec(doc);
  if (headOpenMatch && headOpenMatch.index !== undefined) {
    const insertAt = headOpenMatch.index + headOpenMatch[0].length;
    doc = doc.slice(0, insertAt) + headPrefix + doc.slice(insertAt);
  } else {
    const htmlOpenMatch = /<html\b[^>]*>/i.exec(doc);
    if (htmlOpenMatch && htmlOpenMatch.index !== undefined) {
      const insertAt = htmlOpenMatch.index + htmlOpenMatch[0].length;
      doc = doc.slice(0, insertAt) + `<head>${headPrefix}</head>` + doc.slice(insertAt);
    } else {
      doc = `${headPrefix}${doc}`;
    }
  }

  const withHeadStyle = insertBeforeLastCloseTag(doc, 'head', PREVIEW_STYLE_BLOCK);
  if (withHeadStyle !== null) {
    doc = withHeadStyle;
  } else {
    const bodyOpenMatch = /<body\b[^>]*>/i.exec(doc);
    if (bodyOpenMatch && bodyOpenMatch.index !== undefined) {
      doc = doc.slice(0, bodyOpenMatch.index) + PREVIEW_STYLE_BLOCK + doc.slice(bodyOpenMatch.index);
    } else {
      doc = doc + PREVIEW_STYLE_BLOCK;
    }
  }

  const withBodyScript = insertBeforeLastCloseTag(doc, 'body', PREVIEW_BRIDGE_SCRIPT);
  if (withBodyScript !== null) {
    return withBodyScript;
  }
  const withHtmlScript = insertBeforeLastCloseTag(doc, 'html', PREVIEW_BRIDGE_SCRIPT);
  if (withHtmlScript !== null) {
    return withHtmlScript;
  }
  return doc + PREVIEW_BRIDGE_SCRIPT;
}
