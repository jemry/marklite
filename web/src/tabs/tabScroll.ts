export interface HorizontalScrollMetrics {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  tabLeft: number;
  tabRight: number;
}

const VISIBILITY_EPSILON = 0.5;

/**
 * Compute the minimal horizontal `scrollLeft` needed to keep a tab fully visible
 * inside the scrollable tab strip container.
 */
export function computeTabBarScrollLeft(m: HorizontalScrollMetrics): number {
  if (m.clientWidth <= 0) return m.scrollLeft;

  const maxScrollLeft = Math.max(0, m.scrollWidth - m.clientWidth);
  if (maxScrollLeft === 0) return 0;

  const current = Math.max(0, Math.min(m.scrollLeft, maxScrollLeft));
  const viewLeft = current;
  const viewRight = current + m.clientWidth;

  if (m.tabLeft >= viewLeft - VISIBILITY_EPSILON && m.tabRight <= viewRight + VISIBILITY_EPSILON) {
    return current;
  }

  const tabWidth = m.tabRight - m.tabLeft;
  const next =
    tabWidth >= m.clientWidth || m.tabLeft < viewLeft - VISIBILITY_EPSILON
      ? Math.floor(m.tabLeft)
      : Math.ceil(m.tabRight - m.clientWidth);

  return Math.max(0, Math.min(next, maxScrollLeft));
}

/**
 * Check whether `tabEl` is horizontally visible inside `container` within subpixel tolerance.
 */
export function isTabFullyVisible(container: HTMLElement, tabEl: HTMLElement): boolean {
  if (container.clientWidth <= 0 || !tabEl.isConnected) return false;
  const containerRect = container.getBoundingClientRect();
  const tabRect = tabEl.getBoundingClientRect();
  return (
    tabRect.left >= containerRect.left - VISIBILITY_EPSILON &&
    tabRect.right <= containerRect.right + VISIBILITY_EPSILON
  );
}

/**
 * Scroll `container` horizontally so `tabEl` is fully visible.
 * Uses `getBoundingClientRect()` instead of `offsetLeft` because `.ml-tabs-scroll`
 * does not establish a positioned offset parent.
 */
export function scrollTabElementIntoView(container: HTMLElement, tabEl: HTMLElement): boolean {
  if (container.clientWidth <= 0 || !tabEl.isConnected) return false;

  const containerRect = container.getBoundingClientRect();
  const tabRect = tabEl.getBoundingClientRect();
  const tabLeft = tabRect.left - containerRect.left + container.scrollLeft;
  const tabRight = tabLeft + tabRect.width;

  const next = computeTabBarScrollLeft({
    scrollLeft: container.scrollLeft,
    clientWidth: container.clientWidth,
    scrollWidth: container.scrollWidth,
    tabLeft,
    tabRight
  });

  if (Math.abs(next - container.scrollLeft) > VISIBILITY_EPSILON) {
    container.scrollLeft = next;
    return true;
  }
  return false;
}
