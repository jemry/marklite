import { describe, expect, it } from 'vitest';

import { describeDocTimes, formatDocTimeFull, formatDocTimeShort } from '../formatDocTime';

const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();
const NOW = new Date(2026, 11, 16, 11, 30);

describe('formatDocTimeShort', () => {
  it.each([
    ['当天', at(2026, 12, 16, 9, 5), '今天 09:05'],
    ['当天零点', at(2026, 12, 16, 0, 0), '今天 00:00'],
    ['昨天', at(2026, 12, 15, 23, 59), '昨天 23:59'],
    ['前天', at(2026, 12, 14, 8, 0), '12-14 08:00'],
    ['当年', at(2026, 5, 4, 20, 28), '05-04 20:28'],
    ['跨年', at(2020, 5, 4, 20, 28), '2020-05-04'],
    ['去年最后一天', at(2025, 12, 31, 23, 0), '2025-12-31']
  ])('%s', (_label, ms, want) => {
    expect(formatDocTimeShort(ms, NOW)).toBe(want);
  });

  it('1 月 1 日的「昨天」是去年 12-31', () => {
    expect(formatDocTimeShort(at(2026, 12, 31, 22, 0), new Date(2027, 0, 1, 8, 0))).toBe('昨天 22:00');
  });
});

describe('formatDocTimeFull', () => {
  it('补零到秒', () => {
    expect(formatDocTimeFull(at(2020, 5, 4, 8, 3, 9))).toBe('2020-05-04 08:03:09');
  });
});

describe('describeDocTimes', () => {
  it('两者都有：短文本与悬停全文', () => {
    expect(describeDocTimes({ createdAt: at(2020, 5, 4, 20, 28, 31), modifiedAt: at(2026, 12, 16, 11, 2) }, NOW)).toEqual({
      text: '创建 2020-05-04 · 修改 今天 11:02',
      title: '创建时间：2020-05-04 20:28:31\n修改时间：2026-12-16 11:02:00'
    });
  });

  it('只有一个时只显示它', () => {
    expect(describeDocTimes({ modifiedAt: at(2026, 12, 16, 11, 2) }, NOW)?.text).toBe('修改 今天 11:02');
  });

  it.each([
    [{}],
    [{ createdAt: null, modifiedAt: null }],
    [{ createdAt: Number.NaN, modifiedAt: 0 }]
  ])('没有可用时间返回 null：%j', (t) => {
    expect(describeDocTimes(t, NOW)).toBeNull();
  });
});
