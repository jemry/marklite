import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeNativeMock = vi.fn();
vi.mock('../../bridge', () => ({
  invokeNative: (...args: unknown[]) => invokeNativeMock(...args),
  onNativeEvent: () => () => {}
}));

import {
  buildChmUrl,
  filterToc,
  findTocRow,
  mountChmView,
  pageOf,
  pagesAsToc,
  pruneChmTabState,
  tidyToc,
  topicKey,
  topicTitle,
  unmountChmView,
  type ChmTocNode
} from '../ChmViewer';

const leaf = (t: string, p: string): ChmTocNode => ({ t, p, c: [] });
const group = (t: string, c: ChmTocNode[]): ChmTocNode => ({ t, p: '', c });

describe('CHM topic keys and URLs', () => {
  it('drops the fragment, leading slashes, Windows backslashes and letter case', () => {
    expect(topicKey('a/b.html#top')).toBe('a/b.html');
    expect(topicKey('/A/B.HTML')).toBe('a/b.html');
    expect(topicKey('html\\chapter1.htm#top')).toBe('html/chapter1.htm');
    expect(topicKey('#only-a-fragment')).toBe('');
  });

  it('encodes every path segment on its own, normalizes backslashes, and keeps the fragment readable', () => {
    expect(buildChmUrl('1a', 'zh-cn/topic_1.html')).toBe('mlchm://1a/zh-cn/topic_1.html');
    expect(buildChmUrl('1a', '/guide/a%20b.html#sec-2')).toBe('mlchm://1a/guide/a%2520b.html#sec-2');
    expect(buildChmUrl('1a', 'html\\chapter 1.htm#top')).toBe('mlchm://1a/html/chapter%201.htm#top');
    expect(buildChmUrl('1a', '中文 目录.html')).toBe(
      `mlchm://1a/${encodeURIComponent('中文 目录')}.html`
    );
  });
});

describe('CHM table of contents cleanup', () => {
  it('drops empty rows and turns links to nested sitemap files into plain groups', () => {
    const raw = [
      { t: '', p: '', c: [] },
      { t: ' 前言 ', p: 'intro.html', c: [] },
      { t: '索引', p: 'book.hhk', c: [] },
      { t: '', p: 'part.hhc', c: [leaf('子页', 'p.html')] },
      { t: '坏数据', p: 42, c: null }
    ] as unknown as ChmTocNode[];
    expect(tidyToc(raw)).toEqual([
      leaf('前言', 'intro.html'),
      { t: '索引', p: '', c: [] },
      group('', [leaf('子页', 'p.html')]),
      { t: '坏数据', p: '', c: [] }
    ]);
  });

  it('falls back to the page list, sorted the way people read numbers', () => {
    expect(pagesAsToc(['ch/b10.html', 'ch/b2.html', 'a.html'])).toEqual([
      leaf('a.html', 'a.html'),
      leaf('b2.html', 'ch/b2.html'),
      leaf('b10.html', 'ch/b10.html')
    ]);
  });

  it('finds a row by its index path so the groups above it can be opened', () => {
    const tree = [group('A', [group('B', [leaf('x', 'x.html')]), leaf('y', 'y.html')]), leaf('z', 'z.html')];
    expect(findTocRow(tree, (n) => n.p === 'x.html')).toBe('0.0.0');
    expect(findTocRow(tree, (n) => n.p === 'z.html')).toBe('1');
    expect(findTocRow(tree, (n) => n.p === 'nope')).toBeNull();
  });

  it('names the row that points at a page', () => {
    const tree = [group('A', [leaf('查询', 'sub/q.html#top')])];
    expect(topicTitle(tree, '/SUB/Q.HTML')).toBe('查询');
    expect(topicTitle(tree, 'other.html')).toBe('');
  });
});

describe('CHM table of contents filter', () => {
  const tree = [
    group('接口', [leaf('查询座席状态', 'a.html'), leaf('其他', 'b.html')]),
    leaf('前言', 'i.html'),
    group('告警', [group('阈值', [leaf('设置阈值', 't.html')])])
  ];

  it('keeps a row whose title matches together with everything below it', () => {
    expect(filterToc(tree, '接口')).toEqual([tree[0]]);
  });

  it('keeps the rows on the way to a match and hides their other children', () => {
    expect(filterToc(tree, '阈值')).toEqual([group('告警', [group('阈值', [leaf('设置阈值', 't.html')])])]);
  });

  it('matches regardless of letter case and ignores surrounding blanks', () => {
    expect(filterToc([leaf('QPS 统计', 'q.html')], '  qps ')).toEqual([leaf('QPS 统计', 'q.html')]);
  });

  it('returns the tree untouched for an empty query and an empty list without any match', () => {
    expect(filterToc(tree, '   ')).toBe(tree);
    expect(filterToc(tree, '不存在的词')).toEqual([]);
  });
});

describe('CHM viewer lifecycle and initial nested TOC reveal', () => {
  beforeEach(() => {
    invokeNativeMock.mockReset();
    pruneChmTabState([]);
  });

  it('auto-expands nested TOC groups for the initial page after async load, resets frame on unmount, and prunes closed tabs', async () => {
    document.body.innerHTML = '<div id="root"><div id="tree"></div><iframe id="frame"></iframe></div>';
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = () => {};

    try {
      const tocNodes: ChmTocNode[] = [
        group('Part 1', [
          group('Chapter 1', [
            leaf('Deep Page', 'html\\deep.htm#top')
          ])
        ]),
        group('Part 2', [
          group('Chapter 2', [
            leaf('Other', 'html/other.htm')
          ])
        ])
      ];
      invokeNativeMock.mockResolvedValueOnce({ nodes: tocNodes });

      const root = document.getElementById('root')!;
      const tree = document.getElementById('tree')!;
      const frame = document.getElementById('frame') as HTMLIFrameElement;

      mountChmView({
        tabId: 'tab-a',
        bookId: 'book-nested',
        home: 'html/deep.htm',
        pages: ['html/deep.htm', 'html/other.htm'],
        root,
        tree,
        frame,
        filter: null
      });

      await Promise.resolve();
      await Promise.resolve();

      const chapter1Item = [...tree.querySelectorAll('.ml-chm-toc-item.has-children')].find((el) =>
        el.querySelector('.ml-chm-toc-link')?.textContent === 'Chapter 1'
      );
      const chapter2Item = [...tree.querySelectorAll('.ml-chm-toc-item.has-children')].find((el) =>
        el.querySelector('.ml-chm-toc-link')?.textContent === 'Chapter 2'
      );
      expect(chapter1Item?.classList.contains('expanded')).toBe(true);
      expect(chapter2Item?.classList.contains('expanded')).toBe(false);

      const activeRow = tree.querySelector('.ml-chm-toc-row.active .ml-chm-toc-link');
      expect(activeRow?.textContent).toBe('Deep Page');
      expect(pageOf('tab-a')).toBe('html/deep.htm');

      unmountChmView();
      expect(frame.src).toBe('about:blank');

      pruneChmTabState(['tab-b']);
      expect(pageOf('tab-a')).toBeUndefined();
    } finally {
      unmountChmView();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      document.body.innerHTML = '';
    }
  });
});
