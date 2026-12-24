import { describe, expect, it } from 'vitest';
import {
  buildHtmlPreviewSrcdoc,
  buildLocalHtmlPreviewBaseUrl,
  resolveRelativeHtmlLink
} from '../HtmlPreviewBridge';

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

  it('resolves sibling, parent, and encoded relative HTML links', () => {
    expect(resolveRelativeHtmlLink(cur, 'errors.html')).toBe('/docs/book/chapters/errors.html');
    expect(resolveRelativeHtmlLink(cur, '../index.htm#top')).toBe('/docs/book/index.htm');
    expect(resolveRelativeHtmlLink(cur, './sub/page%201.html?v=2#s1')).toBe('/docs/book/chapters/sub/page 1.html');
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
  it('injects <base> inside <head> and appends preview style + bridge script', () => {
    const html = '<!doctype html><html><head><title>Doc</title></head><body><p>Hello</p></body></html>';
    const out = buildHtmlPreviewSrcdoc(html, { baseUrl: 'marklite://local-doc/tmp/book/' });
    expect(out).toContain('<head><base href="marklite://local-doc/tmp/book/"><title>Doc</title>');
    expect(out).toContain('data-ml-preview-style');
    expect(out).toContain('data-ml-preview-bridge');
  });

  it('handles HTML without <head> and preserves existing <base> tags', () => {
    const noHead = '<html><body><p>Plain</p></body></html>';
    const out1 = buildHtmlPreviewSrcdoc(noHead, { baseUrl: 'marklite://local-doc/a/' });
    expect(out1).toContain('<html><head><base href="marklite://local-doc/a/"></head><body>');

    const withBase = '<html><head><base href="https://existing/"></head><body></body></html>';
    const out2 = buildHtmlPreviewSrcdoc(withBase, { baseUrl: 'marklite://local-doc/a/' });
    expect(out2.match(/<base\b/gi)?.length).toBe(1);
    expect(out2).toContain('https://existing/');
  });

  it('escapes HTML attribute characters in baseUrl', () => {
    const out = buildHtmlPreviewSrcdoc('<p>hi</p>', { baseUrl: 'marklite://local-doc/a"b/' });
    expect(out).toContain('<base href="marklite://local-doc/a&quot;b/">');
  });
});
