import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { computeGutterHeights, estimateColumns } from '../LineGutter';

describe('LineGutter · 列宽估算', () => {
  it('ASCII 记 1 列，中日韩与 emoji 记 2 列，Tab 按 tabSize 计', () => {
    expect(estimateColumns('abc', 2)).toBe(3);
    expect(estimateColumns('中文', 2)).toBe(4);
    expect(estimateColumns('😀a', 2)).toBe(3);
    expect(estimateColumns('\ta', 2)).toBe(3);
  });
});

describe('LineGutter · 行高计算', () => {
  it('不折行时每行都是单倍行高，且不调用测量', () => {
    let calls = 0;
    const h = computeGutterHeights(['a', 'x'.repeat(500)], 20, { wrap: false, charsPerRow: 10, measure: () => { calls++; return 99; } });
    expect(h).toEqual([20, 20]);
    expect(calls).toBe(0);
  });

  it('折行时只测量可能折行的长行，短行直接用单倍行高', () => {
    const measured: string[] = [];
    const h = computeGutterHeights(['short', 'x'.repeat(50), '中'.repeat(30), ''], 20, {
      wrap: true,
      charsPerRow: 40,
      measure: (line) => { measured.push(line); return 60; }
    });
    expect(h).toEqual([20, 60, 60, 20]);
    expect(measured).toHaveLength(2);
  });

  it('测量结果不足一行时按一行计（空行、异常测量）', () => {
    expect(computeGutterHeights(['x'.repeat(50)], 20, { wrap: true, charsPerRow: 10, measure: () => 0 })).toEqual([20]);
  });

  it('属性：输出长度等于行数，且每行高度至少为单倍行高', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 80 }), { maxLength: 40 }), fc.boolean(), (lines, wrap) => {
        const h = computeGutterHeights(lines, 18, { wrap, charsPerRow: 30, measure: (l) => Math.ceil(l.length / 30) * 18 });
        return h.length === lines.length && h.every(x => x >= 18);
      }),
      { numRuns: 200 }
    );
  });
});
