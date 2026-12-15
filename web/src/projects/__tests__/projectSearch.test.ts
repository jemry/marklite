import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  SEARCH_LIMITS,
  buildPreview,
  findMatchesInText,
  groupSearchHits,
  isRelevantFsChange,
  offsetOfLineColumn,
  type SearchHit
} from '../ProjectSearch';

describe('ProjectSearch · findMatchesInText', () => {
  it('同一行多处匹配，occurrence 跨行累计，行号从 1 开始', () => {
    const hits = findMatchesInText('foo bar foo\nbaz\nfoo', 'foo', false);
    expect(hits.map(h => [h.line, h.column, h.occurrence])).toEqual([
      [1, 0, 0],
      [1, 8, 1],
      [3, 0, 2]
    ]);
    expect(hits[0].lineText).toBe('foo bar foo');
  });

  it('默认不区分大小写，可切换为区分', () => {
    expect(findMatchesInText('Foo FOO foo', 'foo', false)).toHaveLength(3);
    expect(findMatchesInText('Foo FOO foo', 'foo', true)).toHaveLength(1);
  });

  it('不重叠匹配', () => {
    expect(findMatchesInText('aaaa', 'aa', false).map(h => h.column)).toEqual([0, 2]);
  });

  it('中文与 emoji：column/length 按 UTF-16 计，与 JS 字符串切片一致', () => {
    const text = '😀 需求说明：需求';
    const hits = findMatchesInText(text, '需求', false);
    expect(hits).toHaveLength(2);
    for (const h of hits) expect(h.lineText.slice(h.column, h.column + h.length)).toBe('需求');
  });

  it('兼容 CRLF 换行', () => {
    const hits = findMatchesInText('a\r\nfoo\r\n', 'foo', false);
    expect(hits).toEqual([{ line: 2, column: 0, length: 3, occurrence: 0, lineText: 'foo' }]);
  });

  it('空关键词无结果', () => {
    expect(findMatchesInText('abc', '', false)).toEqual([]);
  });

  it('属性：每个命中位置的切片都等于关键词（不区分大小写时忽略大小写）', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), fc.string({ minLength: 1, maxLength: 4 }), (text, q) => {
        return findMatchesInText(text, q, false).every(
          h => h.lineText.slice(h.column, h.column + h.length).toLowerCase() === q.toLowerCase()
        );
      }),
      { numRuns: 300 }
    );
  });
});

describe('ProjectSearch · offsetOfLineColumn', () => {
  it('把行列换算为全文偏移', () => {
    const text = 'ab\ncd\nef';
    expect(offsetOfLineColumn(text, 1, 0)).toBe(0);
    expect(offsetOfLineColumn(text, 2, 1)).toBe(4);
    expect(offsetOfLineColumn(text, 3, 2)).toBe(8);
    expect(offsetOfLineColumn(text, 9, 0)).toBe(text.length);
  });

  it('属性：与 findMatchesInText 的行列互相印证', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z ]{0,12}$/), { maxLength: 8 }), (lines) => {
        const text = lines.join('\n');
        return findMatchesInText(text, 'a', true).every(h => text[offsetOfLineColumn(text, h.line, h.column)] === 'a');
      }),
      { numRuns: 200 }
    );
  });
});

describe('ProjectSearch · buildPreview', () => {
  it('短行原样返回并拆出命中部分，去掉行首空白', () => {
    expect(buildPreview('    let foo = 1;', 8, 3)).toEqual({
      before: 'let ',
      match: 'foo',
      after: ' = 1;',
      leadingEllipsis: false,
      trailingEllipsis: false
    });
  });

  it('长行围绕命中截断并加省略标记', () => {
    const line = 'x'.repeat(300) + 'TARGET' + 'y'.repeat(300);
    const p = buildPreview(line, 300, 6, 80);
    expect(p.match).toBe('TARGET');
    expect(p.leadingEllipsis).toBe(true);
    expect(p.trailingEllipsis).toBe(true);
    expect(p.before.length + p.match.length + p.after.length).toBeLessThanOrEqual(80);
  });

  it('截断不会切开代理对（emoji）', () => {
    const line = '😀'.repeat(100) + 'K' + '😀'.repeat(100);
    const p = buildPreview(line, 200, 1, 40);
    expect(p.match).toBe('K');
    for (const part of [p.before, p.after]) {
      expect(/[\uD800-\uDBFF]$/.test(part)).toBe(false);
      expect(/^[\uDC00-\uDFFF]/.test(part)).toBe(false);
    }
  });
});

describe('ProjectSearch · groupSearchHits', () => {
  it('按相对路径排序分组，组内按行号', () => {
    const mk = (path: string, line: number): SearchHit => ({ path, line, column: 0, length: 1, occurrence: 0, text: 'x' });
    const groups = groupSearchHits([mk('/r/b.md', 3), mk('/r/a/z.md', 9), mk('/r/b.md', 1)], '/r');
    expect(groups.map(g => [g.relPath, g.hits.map(h => h.line)])).toEqual([
      ['a/z.md', [9]],
      ['b.md', [1, 3]]
    ]);
  });
});

describe('ProjectSearch · isRelevantFsChange', () => {
  const root = '/w/p';
  it('项目内普通目录的变化相关', () => {
    expect(isRelevantFsChange(root, '/w/p/docs/')).toBe(true);
    expect(isRelevantFsChange(root, '/w/p')).toBe(true);
  });
  it('项目外、同前缀兄弟目录、忽略目录、隐藏目录无关', () => {
    expect(isRelevantFsChange(root, '/w/other')).toBe(false);
    expect(isRelevantFsChange(root, '/w/p2/x')).toBe(false);
    expect(isRelevantFsChange(root, '/w/p/node_modules/pkg')).toBe(false);
    expect(isRelevantFsChange(root, '/w/p/dist')).toBe(false);
    expect(isRelevantFsChange(root, '/w/p/.git/objects')).toBe(false);
  });
});

describe('ProjectSearch · 上限常量', () => {
  it('与规格一致', () => {
    expect(SEARCH_LIMITS).toEqual({ maxMatches: 500, maxFiles: 200, maxFileBytes: 2 * 1024 * 1024 });
  });
});
