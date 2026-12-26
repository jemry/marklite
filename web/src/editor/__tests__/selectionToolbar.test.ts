import { afterEach, describe, expect, it } from 'vitest';
import {
  SELECTION_TOOLBAR_ACTIONS,
  createSelectionToolbar,
  hasSelectableText,
  isDomSelectionBackward,
  isRectVisibleInViewport,
  offsetFrameSelectionRect,
  pickBoundaryLineRect,
  placeSelectionToolbar,
  pickLastLineRect
} from '../SelectionToolbar';

function rect(left: number, top: number, right: number, bottom: number): DOMRect {
  return { left, top, right, bottom, width: right - left, height: bottom - top } as DOMRect;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('placeSelectionToolbar', () => {
  it('prefers above the selection end so the next line stays clickable', () => {
    const p = placeSelectionToolbar(rect(100, 200, 300, 224), 200, 30, 1280, 820);
    expect(p).toEqual({ x: 200, y: 162, above: true }); // 300 - 100 = centered on end; 200 - 8 - 30
  });

  it('flips below when there is no room above (first line of a document)', () => {
    const p = placeSelectionToolbar(rect(100, 10, 300, 34), 200, 30, 1280, 820);
    expect(p).toEqual({ x: 200, y: 42, above: false }); // 34 + 8
  });

  it('clamps horizontally on both viewport edges', () => {
    const leftEdge = placeSelectionToolbar(rect(0, 200, 40, 224), 200, 30, 1280, 820);
    expect(leftEdge.x).toBe(8);
    const rightEdge = placeSelectionToolbar(rect(1000, 200, 1280, 224), 200, 30, 1280, 820);
    expect(rightEdge.x).toBe(1280 - 200 - 8);
  });

  it('never overflows the bottom edge when flipping below in a short viewport', () => {
    const p = placeSelectionToolbar(rect(100, 2, 300, 500), 200, 30, 1280, 520);
    expect(p.above).toBe(false);
    expect(p.y).toBe(520 - 30 - 8);
  });

  it('centers on the selection end even when the selection is wider than the bar', () => {
    const p = placeSelectionToolbar(rect(10, 100, 900, 124), 200, 30, 1280, 820);
    expect(p.x).toBe(800);
  });

  it('centers on anchorX (left edge) for backward selections and clamps aboveTop to maxTop', () => {
    const backward = placeSelectionToolbar({ ...rect(120, 200, 500, 224), anchorX: 120 }, 200, 30, 1280, 820);
    expect(backward).toEqual({ x: 20, y: 162, above: true });

    const offscreenBelow = placeSelectionToolbar(rect(100, 1100, 300, 1124), 200, 30, 1280, 820);
    expect(offscreenBelow.above).toBe(true);
    expect(offscreenBelow.y).toBe(820 - 30 - 8);
  });
});

describe('pickLastLineRect & pickBoundaryLineRect', () => {
  it('uses the last non-empty line rect instead of the bounding box', () => {
    const rects = [rect(20, 100, 600, 124), rect(20, 124, 600, 148), rect(20, 148, 180, 172)] as unknown as DOMRectList;
    expect(pickLastLineRect(rects)).toEqual({ left: 20, top: 148, right: 180, bottom: 172, anchorX: 180 });
    expect(pickBoundaryLineRect(rects, true)).toEqual({ left: 20, top: 100, right: 600, bottom: 124, anchorX: 20 });
  });

  it('skips trailing/leading zero-size rects and returns null for nothing usable', () => {
    const rects = [rect(0, 0, 0, 0), rect(20, 100, 120, 124), rect(0, 0, 0, 0)] as unknown as DOMRectList;
    expect(pickLastLineRect(rects)).toEqual({ left: 20, top: 100, right: 120, bottom: 124, anchorX: 120 });
    expect(pickBoundaryLineRect(rects, true)).toEqual({ left: 20, top: 100, right: 120, bottom: 124, anchorX: 20 });
    expect(pickLastLineRect([] as unknown as DOMRectList)).toBeNull();
  });
});

describe('isDomSelectionBackward', () => {
  it('detects forward and backward selections within one text node and across nodes', () => {
    const p = document.createElement('p');
    const t1 = document.createTextNode('hello ');
    const t2 = document.createTextNode('world');
    p.append(t1, t2);
    document.body.appendChild(p);

    const sameFwd = { anchorNode: t1, anchorOffset: 1, focusNode: t1, focusOffset: 4 } as unknown as Selection;
    const sameBack = { anchorNode: t1, anchorOffset: 4, focusNode: t1, focusOffset: 1 } as unknown as Selection;
    const crossFwd = { anchorNode: t1, anchorOffset: 0, focusNode: t2, focusOffset: 2 } as unknown as Selection;
    const crossBack = { anchorNode: t2, anchorOffset: 2, focusNode: t1, focusOffset: 0 } as unknown as Selection;

    expect(isDomSelectionBackward(sameFwd)).toBe(false);
    expect(isDomSelectionBackward(sameBack)).toBe(true);
    expect(isDomSelectionBackward(crossFwd)).toBe(false);
    expect(isDomSelectionBackward(crossBack)).toBe(true);
  });
});

describe('isRectVisibleInViewport', () => {
  it('returns false once the line scrolls outside container bounds', () => {
    const bounds = { left: 0, right: 1000, top: 80, bottom: 600 };
    expect(isRectVisibleInViewport(rect(100, 200, 200, 224), bounds)).toBe(true);
    expect(isRectVisibleInViewport(rect(100, 50, 200, 82), bounds)).toBe(false);
    expect(isRectVisibleInViewport(rect(100, 598, 200, 624), bounds)).toBe(false);
  });
});

describe('hasSelectableText', () => {
  it('rejects empty and whitespace-only selections', () => {
    expect(hasSelectableText('')).toBe(false);
    expect(hasSelectableText('   \n\t ')).toBe(false);
    expect(hasSelectableText(' 零污染 ')).toBe(true);
  });
});

describe('offsetFrameSelectionRect', () => {
  const frame = { left: 200, top: 100, right: 1000, bottom: 700 };

  it('translates iframe-viewport coordinates into host-viewport coordinates', () => {
    expect(offsetFrameSelectionRect({ left: 40, right: 160, top: 20, bottom: 44 }, frame)).toEqual({
      left: 240, right: 360, top: 120, bottom: 144
    });
  });

  it('clamps values reported outside the iframe bounds while still visible', () => {
    expect(offsetFrameSelectionRect({ left: -500, right: 99999, top: -1, bottom: 50, anchorX: 99999 }, frame)).toEqual({
      left: 200, right: 1000, top: 100, bottom: 150, anchorX: 1000
    });
  });

  it('returns null when selection has scrolled out of the iframe viewport', () => {
    expect(offsetFrameSelectionRect({ left: 20, right: 120, top: -30, bottom: 2 }, frame)).toBeNull();
    expect(offsetFrameSelectionRect({ left: 20, right: 120, top: 598, bottom: 630 }, frame)).toBeNull();
  });

  it('rejects non-numeric, non-finite and malformed payloads from the untrusted frame', () => {
    expect(offsetFrameSelectionRect(null, frame)).toBeNull();
    expect(offsetFrameSelectionRect('1,2,3,4', frame)).toBeNull();
    expect(offsetFrameSelectionRect({ left: '0', right: 1, top: 1, bottom: 2 }, frame)).toBeNull();
    expect(offsetFrameSelectionRect({ left: NaN, right: 1, top: 1, bottom: 2 }, frame)).toBeNull();
    expect(offsetFrameSelectionRect({ left: Infinity, right: 1, top: 1, bottom: 2 }, frame)).toBeNull();
    expect(offsetFrameSelectionRect({ left: 0, right: 1, top: 1 }, frame)).toBeNull();
  });
});

describe('createSelectionToolbar', () => {
  function setup(initialRich: boolean, initialHasAnn = false) {
    const state = { rich: initialRich, hasAnn: initialHasAnn };
    const actions: string[] = [];
    const menus: { x: number; y: number }[] = [];
    let lastOrigin: { x: number; y: number } | null = null;
    const root = document.createElement('div');
    document.body.appendChild(root);
    const bar = createSelectionToolbar(root, {
      supportsVisualHighlight: () => state.rich,
      hasSelectionAnnotation: () => state.hasAnn,
      onAction: (action, origin) => {
        actions.push(action);
        lastOrigin = origin;
      },
      onContextMenu: (pt) => menus.push(pt)
    });
    return { root, bar, state, actions, menus, lastOrigin: () => lastOrigin };
  }

  it('builds one button per action and starts hidden', () => {
    const { root, bar } = setup(true);
    expect(root.querySelectorAll('[data-sel-ann]')).toHaveLength(SELECTION_TOOLBAR_ACTIONS.length);
    expect(bar.isVisible()).toBe(false);
  });

  it('hides the inline-mark swatches in plain-text modes but keeps comment / tag / AI / more', () => {
    const { root, bar } = setup(false, false);
    bar.show(rect(100, 100, 300, 124));
    expect(root.querySelector('[data-sel-ann="red"]')!.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('[data-sel-ann="yellow"]')!.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('[data-sel-ann="clear"]')!.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('[data-sel-ann="comment"]')!.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('[data-sel-ann="more"]')!.classList.contains('hidden')).toBe(false);
    // 分隔线不能在行内标记整组隐藏后孤零零留在最前面
    expect(root.querySelector('.ml-sel-div')!.classList.contains('hidden')).toBe(true);
  });

  it('shows clear button and divider dynamically when selection has an annotation across rich/plain modes', () => {
    const { root, bar, state, actions } = setup(false, true);
    bar.show(rect(100, 100, 300, 124));
    expect(root.querySelector('[data-sel-ann="red"]')!.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('[data-sel-ann="clear"]')!.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('.ml-sel-div')!.classList.contains('hidden')).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-sel-ann="clear"]')!.click();
    expect(actions).toEqual(['clear']);

    state.rich = true;
    state.hasAnn = false;
    bar.show(rect(100, 100, 300, 124));
    expect(root.querySelector('[data-sel-ann="red"]')!.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('[data-sel-ann="clear"]')!.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('.ml-sel-div')!.classList.contains('hidden')).toBe(false);
  });

  it('shows the swatches and their divider again when switching back to a rich mode', () => {
    const { root, bar, state } = setup(false);
    bar.show(rect(100, 100, 300, 124));
    state.rich = true;
    bar.show(rect(100, 100, 300, 124));
    expect(root.querySelector('[data-sel-ann="red"]')!.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('.ml-sel-div')!.classList.contains('hidden')).toBe(false);
  });

  it('prevents the default mousedown so focus and selection stay in the editor', () => {
    const { root, bar } = setup(true);
    bar.show(rect(100, 100, 300, 124));
    const down = new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true });
    root.querySelector('[data-sel-ann="yellow"]')!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    // 右键按下不拦截，交给 contextmenu 流程
    const rightDown = new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true });
    root.dispatchEvent(rightDown);
    expect(rightDown.defaultPrevented).toBe(false);
  });

  it('runs the clicked action once, hands over the bar origin, then hides', () => {
    const { root, bar, actions, lastOrigin } = setup(true);
    let bubbled = 0;
    document.addEventListener('click', () => bubbled++);
    bar.show(rect(100, 300, 300, 324));
    const before = bar.origin();
    // jsdom 不做布局（工具条高为 0、视口 1024 宽）：x = 300 - 0 / 2，y = 300 - 8 - 0
    expect(before).toEqual({ x: 300, y: 292 });
    root.querySelector<HTMLButtonElement>('[data-sel-ann="comment"]')!.click();
    expect(actions).toEqual(['comment']);
    expect(lastOrigin()).toEqual(before);
    expect(bar.isVisible()).toBe(false);
    expect(bar.origin()).toBeNull();
    // 冒泡到 document 会被「点击目标不在浮层内」的收起逻辑误关掉接力打开的评论框
    expect(bubbled).toBe(0);
  });

  it('forwards the more action so the host can open the full menu at the bar', () => {
    const { root, bar, actions } = setup(false);
    bar.show(rect(100, 300, 300, 324));
    root.querySelector<HTMLButtonElement>('[data-sel-ann="more"]')!.click();
    expect(actions).toEqual(['more']);
  });

  it('opens the more menu immediately on left mousedown without double-firing on trailing click or swallowing next button click', () => {
    const { root, bar, actions } = setup(true);
    bar.show(rect(100, 300, 300, 324));
    const moreBtn = root.querySelector<HTMLButtonElement>('[data-sel-ann="more"]')!;
    const down = new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true });
    moreBtn.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(actions).toEqual(['more']);
    expect(bar.isVisible()).toBe(false);
    // 松手后派发的 more click 不应重复触发第二次
    moreBtn.click();
    expect(actions).toEqual(['more']);

    // 即使上一次 more 的 mousedown 之后浏览器没派发 click，也不能吞掉下一次点击其他按钮
    bar.show(rect(100, 300, 300, 324));
    moreBtn.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    bar.show(rect(100, 300, 300, 324));
    root.querySelector<HTMLButtonElement>('[data-sel-ann="comment"]')!.click();
    expect(actions).toEqual(['more', 'more', 'comment']);
  });

  it('ignores clicks that land on the bar background', () => {
    const { root, bar, actions } = setup(true);
    bar.show(rect(100, 300, 300, 324));
    root.click();
    expect(actions).toEqual([]);
    expect(bar.isVisible()).toBe(true);
  });

  it('opens the full menu at the pointer on right-click and closes itself', () => {
    const { root, bar, menus } = setup(true);
    bar.show(rect(100, 300, 300, 324));
    const ctx = new MouseEvent('contextmenu', { clientX: 77, clientY: 88, bubbles: true, cancelable: true });
    root.dispatchEvent(ctx);
    expect(ctx.defaultPrevented).toBe(true);
    expect(menus).toEqual([{ x: 77, y: 88 }]);
    expect(bar.isVisible()).toBe(false);
  });

  it('returns a copy of the origin so callers cannot mutate internal state', () => {
    const { bar } = setup(true);
    bar.show(rect(100, 300, 300, 324));
    bar.origin()!.x = 9999;
    expect(bar.origin()!.x).toBe(300);
  });
});
