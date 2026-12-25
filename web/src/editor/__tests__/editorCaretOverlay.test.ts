import { describe, it, expect } from 'vitest';
import { computeNormalizedCaretBox } from '../EditorCaretOverlay';

describe('EditorCaretOverlay geometry normalization', () => {
  it('centers caret on adjacent character bounds even when WebKit stretches rawRect upward on line 2', () => {
    // Reproduces the exact WKWebView multi-line caret stretch:
    // Line 2 glyph occupies y=102..116.5 (height 14.5pt), while WebKit stretches caret top up to y=90.5 (height 26pt).
    const box = computeNormalizedCaretBox({
      rawRect: { left: 200, top: 90.5, bottom: 116 },
      charRect: { left: 192, right: 200, top: 102, bottom: 116.5 },
      fontSize: 15.5,
      scrollerRect: { left: 0, top: 0 },
      scrollLeft: 0,
      scrollTop: 0
    });

    expect(box.left).toBe(200);
    expect(box.height).toBe(19);
    // Centered around (102 + 116.5)/2 = 109.25 -> top = 100, bottom = 119 (no upward overshoot!)
    expect(box.top).toBe(100);
  });

  it('produces identical caret height on line 1 and line 2 of a 15.5px paragraph', () => {
    const line1 = computeNormalizedCaretBox({
      rawRect: { left: 140, top: 43, bottom: 61 },
      charRect: { left: 126, right: 140, top: 46, bottom: 59 },
      fontSize: 15.5,
      scrollerRect: { left: 20, top: 10 },
      scrollLeft: 0,
      scrollTop: 100
    });
    const line2 = computeNormalizedCaretBox({
      rawRect: { left: 140, top: 61, bottom: 87 },
      charRect: { left: 126, right: 140, top: 73, bottom: 86 },
      fontSize: 15.5,
      scrollerRect: { left: 20, top: 10 },
      scrollLeft: 0,
      scrollTop: 100
    });

    expect(line1.height).toBe(19);
    expect(line2.height).toBe(19);
    expect(line2.top - line1.top).toBe(27);
  });

  it('anchors to bottom when rawRect is stretched on an empty line with no adjacent charRect', () => {
    const box = computeNormalizedCaretBox({
      rawRect: { left: 80, top: 100, bottom: 127 },
      charRect: null,
      fontSize: 15.5,
      scrollerRect: { left: 0, top: 0 },
      scrollLeft: 0,
      scrollTop: 0
    });

    expect(box.height).toBe(19);
    expect(box.top).toBe(108); // 127 - 19
  });

  it('scales caret height cleanly for H1 headings and code blocks', () => {
    const h1 = computeNormalizedCaretBox({
      rawRect: { left: 50, top: 10, bottom: 50 },
      charRect: { left: 30, right: 50, top: 14, bottom: 46 },
      fontSize: 31,
      scrollerRect: { left: 0, top: 0 },
      scrollLeft: 0,
      scrollTop: 0
    });
    const code = computeNormalizedCaretBox({
      rawRect: { left: 50, top: 80, bottom: 101 },
      charRect: { left: 42, right: 50, top: 84, bottom: 99 },
      fontSize: 13,
      scrollerRect: { left: 0, top: 0 },
      scrollLeft: 0,
      scrollTop: 0
    });

    expect(h1.height).toBe(38);
    expect(code.height).toBe(16);
  });
});
