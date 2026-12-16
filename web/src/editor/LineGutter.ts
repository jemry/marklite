// Line-number gutter for plain textareas (code workspace & Markdown source mode).
// With soft wrap on, one logical line may span several visual rows, so each number gets the
// measured height of its line. Only lines that could wrap are measured, keeping large files cheap.

export interface GutterLayoutOptions {
  wrap: boolean;
  /** How many monospace columns fit on one visual row */
  charsPerRow: number;
  /** Rendered height of one logical line (only called for lines that may wrap) */
  measure: (line: string) => number;
}

/** Rough column width of a line in a monospace font: CJK / emoji are double width, tabs expand. */
export function estimateColumns(line: string, tabSize = 2): number {
  let cols = 0;
  for (const ch of line) {
    if (ch === '\t') cols += tabSize;
    else cols += (ch.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1;
  }
  return cols;
}

export function computeGutterHeights(lines: string[], lineHeight: number, opts: GutterLayoutOptions): number[] {
  return lines.map((line) => {
    // Over-measuring is only a perf cost; under-measuring would misalign, so measure at 90% of a row
    if (!opts.wrap || estimateColumns(line) < opts.charsPerRow * 0.9) return lineHeight;
    return Math.max(lineHeight, opts.measure(line));
  });
}

/**
 * Keeps `gutter` in step with `textarea`: the textarea is auto-sized to its content (the outer
 * scroller scrolls, never the textarea), and each line number is laid out at its wrapped height.
 */
export class LineGutter {
  private readonly mirror: HTMLDivElement;
  private frame = 0;
  private lastKey = '';

  constructor(private readonly textarea: HTMLTextAreaElement, private readonly gutter: HTMLElement, private readonly scroller?: HTMLElement) {
    this.mirror = document.createElement('div');
    this.mirror.className = 'ml-gutter-mirror';
    this.mirror.setAttribute('aria-hidden', 'true');
    document.body.appendChild(this.mirror);
    textarea.addEventListener('input', () => this.update());
    if (typeof ResizeObserver !== 'undefined') {
      // Width changes re-wrap lines; also fires when the textarea goes from hidden to visible
      new ResizeObserver(() => this.update()).observe(textarea);
    }
  }

  /** Schedule a re-layout on the next frame (coalesces bursts of input). */
  update(): void {
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  render(): void {
    const ta = this.textarea;
    if (ta.classList.contains('hidden') || !ta.isConnected) return;
    const cs = getComputedStyle(ta);
    const lineHeight = parseFloat(cs.lineHeight) || 20;
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const contentWidth = Math.max(0, ta.clientWidth - padX);
    const wrap = cs.whiteSpace !== 'pre';
    const lines = ta.value.split('\n');

    // Skip work when nothing that affects layout has changed
    const key = `${ta.value.length}:${lines.length}:${contentWidth}:${wrap}:${cs.font}`;
    if (key === this.lastKey && ta.value === this.lastValue) return;
    this.lastKey = key;
    this.lastValue = ta.value;

    const m = this.mirror;
    m.style.cssText = `position:absolute;visibility:hidden;left:-99999px;top:0;width:${contentWidth}px;` +
      `font:${cs.font};letter-spacing:${cs.letterSpacing};tab-size:${cs.tabSize};` +
      `white-space:${cs.whiteSpace};overflow-wrap:${cs.overflowWrap};word-break:${cs.wordBreak};`;
    // Measure glyph width with an inline span: the block mirror itself is always contentWidth wide
    const probe = document.createElement('span');
    probe.textContent = 'M'.repeat(10);
    m.replaceChildren(probe);
    const charWidth = probe.getBoundingClientRect().width / 10 || 8;
    const charsPerRow = Math.max(1, Math.floor(contentWidth / charWidth));

    const heights = computeGutterHeights(lines, lineHeight, {
      wrap,
      charsPerRow,
      measure: (line) => {
        m.textContent = line || '​';
        return m.getBoundingClientRect().height;
      }
    });

    const rows = heights.map((h, i) => {
      const row = document.createElement('div');
      row.className = 'ml-gutter-row';
      row.style.height = `${h}px`;
      row.textContent = String(i + 1);
      return row;
    });
    this.gutter.replaceChildren(...rows);
    this.gutter.style.paddingTop = cs.paddingTop;
    this.gutter.style.paddingBottom = cs.paddingBottom;

    // Auto-size the textarea so it never scrolls internally; keep the outer scroll position steady
    const keep = this.scroller?.scrollTop;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
    if (this.scroller && keep !== undefined) this.scroller.scrollTop = keep;
  }

  private lastValue = '';
}
