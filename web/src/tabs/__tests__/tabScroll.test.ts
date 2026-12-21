// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  computeTabBarScrollLeft,
  isTabFullyVisible,
  scrollTabElementIntoView
} from '../tabScroll';

function mockRect(left: number, width: number): DOMRect {
  return {
    left,
    right: left + width,
    top: 0,
    bottom: 25,
    width,
    height: 25,
    x: left,
    y: 0,
    toJSON: () => ({})
  } as DOMRect;
}

function setupScrollStrip(opts: {
  containerLeft?: number;
  clientWidth: number;
  scrollWidth: number;
  scrollLeft: number;
  tabViewportLeft: number;
  tabWidth: number;
}) {
  const container = document.createElement('div');
  const tab = document.createElement('div');
  container.appendChild(tab);
  document.body.appendChild(container);

  Object.defineProperty(container, 'clientWidth', { configurable: true, get: () => opts.clientWidth });
  Object.defineProperty(container, 'scrollWidth', { configurable: true, get: () => opts.scrollWidth });
  let scrollLeft = opts.scrollLeft;
  Object.defineProperty(container, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeft,
    set: (v: number) => {
      scrollLeft = v;
    }
  });

  const containerLeft = opts.containerLeft ?? 0;
  container.getBoundingClientRect = () => mockRect(containerLeft, opts.clientWidth);
  tab.getBoundingClientRect = () => mockRect(opts.tabViewportLeft, opts.tabWidth);

  return {
    container,
    tab,
    cleanup: () => container.remove()
  };
}

describe('computeTabBarScrollLeft', () => {
  it('returns current scrollLeft when tab is already fully visible', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 100,
        clientWidth: 400,
        scrollWidth: 1200,
        tabLeft: 100,
        tabRight: 250
      })
    ).toBe(100);

    // Subpixel rounding tolerance within ±0.5px
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 100,
        clientWidth: 400,
        scrollWidth: 1200,
        tabLeft: 99.6,
        tabRight: 500.4
      })
    ).toBe(100);
  });

  it('scrolls right when tab is completely past the right edge', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 0,
        clientWidth: 400,
        scrollWidth: 1200,
        tabLeft: 900,
        tabRight: 1060
      })
    ).toBe(660);
  });

  it('scrolls right minimally when tab is partially clipped on the right', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 100,
        clientWidth: 400,
        scrollWidth: 1200,
        tabLeft: 420,
        tabRight: 560.2
      })
    ).toBe(161);
  });

  it('scrolls left when tab is completely off-screen to the left', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 500,
        clientWidth: 400,
        scrollWidth: 1200,
        tabLeft: 120,
        tabRight: 260
      })
    ).toBe(120);
  });

  it('scrolls left minimally when tab is partially clipped on the left', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 200,
        clientWidth: 400,
        scrollWidth: 1200,
        tabLeft: 140.8,
        tabRight: 280
      })
    ).toBe(140);
  });

  it('aligns start of tab to left edge when tab is wider than container', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 0,
        clientWidth: 200,
        scrollWidth: 1000,
        tabLeft: 300,
        tabRight: 620
      })
    ).toBe(300);
  });

  it('returns 0 when there is no overflow', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 50,
        clientWidth: 500,
        scrollWidth: 400,
        tabLeft: 100,
        tabRight: 220
      })
    ).toBe(0);
  });

  it('returns scrollLeft unchanged when clientWidth <= 0', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 123,
        clientWidth: 0,
        scrollWidth: 800,
        tabLeft: 600,
        tabRight: 750
      })
    ).toBe(123);
  });

  it('clamps stale scrollLeft greater than maxScrollLeft', () => {
    expect(
      computeTabBarScrollLeft({
        scrollLeft: 950,
        clientWidth: 400,
        scrollWidth: 1000,
        tabLeft: 700,
        tabRight: 850
      })
    ).toBe(600);
  });
});

describe('DOM helpers', () => {
  it('isTabFullyVisible checks viewport bounds with subpixel tolerance', () => {
    const visible = setupScrollStrip({
      containerLeft: 50,
      clientWidth: 400,
      scrollWidth: 1000,
      scrollLeft: 100,
      tabViewportLeft: 49.6,
      tabWidth: 150
    });
    expect(isTabFullyVisible(visible.container, visible.tab)).toBe(true);
    visible.cleanup();

    const clipped = setupScrollStrip({
      containerLeft: 50,
      clientWidth: 400,
      scrollWidth: 1000,
      scrollLeft: 100,
      tabViewportLeft: 360,
      tabWidth: 150
    });
    expect(isTabFullyVisible(clipped.container, clipped.tab)).toBe(false);
    clipped.cleanup();
  });

  it('isTabFullyVisible returns false when container has zero width or tab is disconnected', () => {
    const zero = setupScrollStrip({
      clientWidth: 0,
      scrollWidth: 500,
      scrollLeft: 0,
      tabViewportLeft: 0,
      tabWidth: 100
    });
    expect(isTabFullyVisible(zero.container, zero.tab)).toBe(false);
    zero.cleanup();

    const detached = setupScrollStrip({
      clientWidth: 400,
      scrollWidth: 800,
      scrollLeft: 0,
      tabViewportLeft: 0,
      tabWidth: 100
    });
    detached.tab.remove();
    expect(isTabFullyVisible(detached.container, detached.tab)).toBe(false);
    detached.cleanup();
  });

  it('scrollTabElementIntoView scrolls container to reveal off-screen tab on the right', () => {
    const { container, tab, cleanup } = setupScrollStrip({
      containerLeft: 20,
      clientWidth: 400,
      scrollWidth: 1200,
      scrollLeft: 0,
      tabViewportLeft: 920, // relative 900..1060
      tabWidth: 160
    });
    expect(scrollTabElementIntoView(container, tab)).toBe(true);
    expect(container.scrollLeft).toBe(660);
    cleanup();
  });

  it('scrollTabElementIntoView scrolls container left when tab is off-screen on the left', () => {
    const { container, tab, cleanup } = setupScrollStrip({
      containerLeft: 20,
      clientWidth: 400,
      scrollWidth: 1200,
      scrollLeft: 500,
      tabViewportLeft: -380, // relative -400 + 500 = 100..260
      tabWidth: 160
    });
    expect(scrollTabElementIntoView(container, tab)).toBe(true);
    expect(container.scrollLeft).toBe(100);
    cleanup();
  });

  it('scrollTabElementIntoView returns false when tab is already visible', () => {
    const { container, tab, cleanup } = setupScrollStrip({
      containerLeft: 20,
      clientWidth: 400,
      scrollWidth: 1200,
      scrollLeft: 100,
      tabViewportLeft: 120,
      tabWidth: 120
    });
    expect(scrollTabElementIntoView(container, tab)).toBe(false);
    expect(container.scrollLeft).toBe(100);
    cleanup();
  });
});
