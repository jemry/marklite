import { afterEach, describe, expect, it } from 'vitest';
import {
  buildHtmlPreviewSrcdoc,
  buildLocalHtmlPreviewBaseUrl,
  resolveRelativeHtmlLink
} from '../HtmlPreviewBridge';

const EXPECTED_CSP = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'; object-src 'none';">`;

describe('buildLocalHtmlPreviewBaseUrl', () => {
  it('returns null outside native marklite: protocol or for unsaved drafts', () => {
    expect(buildLocalHtmlPreviewBaseUrl('/tmp/book/index.html', 'http:')).toBeNull();
    expect(buildLocalHtmlPreviewBaseUrl(null, 'marklite:')).toBeNull();
    expect(buildLocalHtmlPreviewBaseUrl('', 'marklite:')).toBeNull();
    expect(buildLocalHtmlPreviewBaseUrl('relative/index.html', 'marklite:')).toBeNull();
  });

  it('builds a percent-encoded marklite://local-doc directory base URL', () => {
    expect(buildLocalHtmlPreviewBaseUrl('/tmp/huawei api/接口文档/index.html', 'marklite:')).toBe(
      'marklite://local-doc/tmp/huawei%20api/%E6%8E%A5%E5%8F%A3%E6%96%87%E6%A1%A3/'
    );
    expect(buildLocalHtmlPreviewBaseUrl('/index.html', 'marklite:')).toBe('marklite://local-doc/');
  });
});

describe('resolveRelativeHtmlLink', () => {
  const cur = '/docs/book/chapters/api.html';

  it('resolves sibling, parent, encoded, and backslash relative HTML links', () => {
    expect(resolveRelativeHtmlLink(cur, 'errors.html')).toBe('/docs/book/chapters/errors.html');
    expect(resolveRelativeHtmlLink(cur, '../index.htm#top')).toBe('/docs/book/index.htm');
    expect(resolveRelativeHtmlLink(cur, './sub/page%201.html?v=2#s1')).toBe('/docs/book/chapters/sub/page 1.html');
    expect(resolveRelativeHtmlLink(cur, 'html\\chapter1.htm#top')).toBe('/docs/book/chapters/html/chapter1.htm');
    expect(resolveRelativeHtmlLink(cur, '..%5cindex.html#sec')).toBe('/docs/book/index.html');
  });

  it('rejects external URLs, anchors, and non-HTML targets', () => {
    expect(resolveRelativeHtmlLink(cur, '#section-1')).toBeNull();
    expect(resolveRelativeHtmlLink(cur, 'https://example.com/a.html')).toBeNull();
    expect(resolveRelativeHtmlLink(cur, 'mailto:test@example.com')).toBeNull();
    expect(resolveRelativeHtmlLink(cur, 'javascript:void(0)')).toBeNull();
    expect(resolveRelativeHtmlLink(cur, '../css/main.css')).toBeNull();
    expect(resolveRelativeHtmlLink(cur, 'img/logo.png')).toBeNull();
    expect(resolveRelativeHtmlLink(null, 'errors.html')).toBeNull();
  });
});

describe('buildHtmlPreviewSrcdoc', () => {
  it('injects CSP + <base> + style inside <head> and bridge script before </body>', () => {
    const html = '<!doctype html><html><head><title>Doc</title></head><body><p>Hello</p></body></html>';
    const out = buildHtmlPreviewSrcdoc(html, { baseUrl: 'marklite://local-doc/tmp/book/' });
    expect(out).toContain(`<head>${EXPECTED_CSP}<base href="marklite://local-doc/tmp/book/"><title>Doc</title>`);
    expect(out.indexOf('data-ml-preview-style')).toBeLessThan(out.indexOf('</head>'));
    expect(out.indexOf('data-ml-preview-bridge')).toBeLessThan(out.indexOf('</body>'));
  });

  it('always prepends strict CSP even if the document declares a permissive CSP meta', () => {
    const html = '<html><head><meta http-equiv="Content-Security-Policy" content="connect-src *"></head><body></body></html>';
    const out = buildHtmlPreviewSrcdoc(html);
    expect(out.startsWith(`<html><head>${EXPECTED_CSP}`)).toBe(true);
  });

  it('handles HTML without <head> or </body> and preserves existing <base> tags', () => {
    const noHead = '<html><body><p>Plain</p></body></html>';
    const out1 = buildHtmlPreviewSrcdoc(noHead, { baseUrl: 'marklite://local-doc/a/' });
    expect(out1).toContain(`<html><head>${EXPECTED_CSP}<base href="marklite://local-doc/a/">`);
    expect(out1.indexOf('data-ml-preview-style')).toBeLessThan(out1.indexOf('</head>'));
    expect(out1.indexOf('data-ml-preview-bridge')).toBeLessThan(out1.indexOf('</body>'));

    const noBody = '<html><head></head><p>No body</p></html>';
    const outNoBody = buildHtmlPreviewSrcdoc(noBody);
    expect(outNoBody.indexOf('data-ml-preview-bridge')).toBeLessThan(outNoBody.indexOf('</html>'));

    const withBase = '<html><head><base href="https://existing/"></head><body></body></html>';
    const out2 = buildHtmlPreviewSrcdoc(withBase, { baseUrl: 'marklite://local-doc/a/' });
    expect(out2.match(/<base\b/gi)?.length).toBe(1);
    expect(out2).toContain('https://existing/');
  });

  it('escapes HTML attribute characters in baseUrl', () => {
    const out = buildHtmlPreviewSrcdoc('<p>hi</p>', { baseUrl: 'marklite://local-doc/a"b/' });
    expect(out).toContain(`${EXPECTED_CSP}<base href="marklite://local-doc/a&quot;b/">`);
  });
});

function createPreviewSandbox(bodyHtml: string) {
  const srcdoc = buildHtmlPreviewSrcdoc(`<!doctype html><html><head></head><body>${bodyHtml}</body></html>`);
  const match = /<script data-ml-preview-bridge>([\s\S]*?)<\/script>/.exec(srcdoc);
  if (!match) throw new Error('missing preview bridge script');

  document.body.innerHTML = bodyHtml;
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = () => {};

  const posted: unknown[] = [];
  const winListeners = new Map<string, Array<(e: unknown) => void>>();
  const docListeners = new Map<string, Array<(e: unknown) => void>>();

  const fakeWindow = {
    getSelection: () => window.getSelection(),
    addEventListener(type: string, fn: (e: unknown) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    }
  };
  const docProxy = new Proxy(document, {
    get(target, prop) {
      if (prop === 'addEventListener') {
        return (type: string, fn: (e: unknown) => void) => {
          const list = docListeners.get(type) ?? [];
          list.push(fn);
          docListeners.set(type, list);
        };
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
  const fakeParent = {
    postMessage(msg: unknown) {
      posted.push(msg);
    }
  };

  const run = new Function('window', 'document', 'parent', 'NodeFilter', 'setTimeout', match[1]);
  run(fakeWindow, docProxy, fakeParent, NodeFilter, () => 0);

  return {
    posted,
    dispatchMessage(data: unknown) {
      for (const fn of winListeners.get('message') ?? []) fn({ data });
    },
    dispatchClick(event: MouseEvent) {
      for (const fn of docListeners.get('click') ?? []) fn(event);
    },
    restore() {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  };
}

describe('preview bridge script behavior', () => {
  let activeRestore: (() => void) | null = null;
  afterEach(() => {
    activeRestore?.();
    activeRestore = null;
    document.body.innerHTML = '';
  });

  it('highlights cross-block quotes using whitespace-normalized fallback', () => {
    const box = createPreviewSandbox('<h1>Title</h1><p>Body text</p>');
    activeRestore = box.restore;
    box.dispatchMessage({
      __mlHtmlRenderAnns: [{ id: 'a1', style: 'comment', quote: 'Title\nBody' }]
    });
    const marks = [...document.querySelectorAll('mark.ml-html-ann')];
    expect(marks.map((m) => m.textContent)).toEqual(['Title', 'Body']);
    expect(marks.every((m) => m.getAttribute('data-ann-id') === 'a1')).toBe(true);
    expect(marks.every((m) => m.getAttribute('data-ann-style') === 'comment')).toBe(true);
  });

  it('highlights duplicate quotes on distinct occurrences without nesting <mark>', () => {
    const box = createPreviewSandbox('<p>timeout first, then timeout second</p>');
    activeRestore = box.restore;
    box.dispatchMessage({
      __mlHtmlRenderAnns: [
        { id: 'a1', style: 'red', quote: 'timeout' },
        { id: 'a2', style: 'blue', quote: 'timeout' },
        { id: 'a3', style: 'yellow', quote: 'timeout' }
      ]
    });
    const marks = [...document.querySelectorAll('mark.ml-html-ann')];
    expect(marks).toHaveLength(2);
    expect(marks[0].getAttribute('data-ann-id')).toBe('a1');
    expect(marks[0].getAttribute('data-ann-style')).toBe('red');
    expect(marks[1].getAttribute('data-ann-id')).toBe('a2');
    expect(marks[1].getAttribute('data-ann-style')).toBe('blue');
    expect(document.querySelectorAll('mark mark')).toHaveLength(0);
  });

  it('does not falsely match across an already-marked span', () => {
    const box = createPreviewSandbox('<p>fooXbar</p>');
    activeRestore = box.restore;
    box.dispatchMessage({
      __mlHtmlRenderAnns: [
        { id: 'a1', style: 'red', quote: 'X' },
        { id: 'a2', style: 'blue', quote: 'foobar' }
      ]
    });
    const marks = [...document.querySelectorAll('mark.ml-html-ann')];
    expect(marks.map((m) => m.textContent)).toEqual(['X']);
  });

  it('preserves annotation style when scrollToAnnotation wraps a missing mark', () => {
    const box = createPreviewSandbox('<p>Sample paragraph for scroll</p>');
    activeRestore = box.restore;
    box.dispatchMessage({
      __mlHtmlScrollToAnn: { id: 's1', quote: 'Sample paragraph', style: 'explain' }
    });
    const mark = document.querySelector('mark.ml-html-ann[data-ann-id="s1"]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('data-ann-style')).toBe('explain');
    expect(mark?.classList.contains('ml-html-ann-focus')).toBe(true);
  });

  it('ignores synthetic untrusted click events on relative HTML links', () => {
    const box = createPreviewSandbox('<a id="next" href="next.html">Next</a>');
    activeRestore = box.restore;
    const link = document.getElementById('next')!;
    const evt = new MouseEvent('click', { bubbles: true, cancelable: true });
    Object.defineProperty(evt, 'target', { value: link });
    box.dispatchClick(evt);
    expect(box.posted.some((m) => typeof m === 'object' && m !== null && '__mlHtmlNav' in m)).toBe(false);
  });
});
