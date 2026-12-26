/**
 * 划词快捷工具条（Selection Toolbar）
 * - 选中文字后自动浮现在选区末尾上方（上方放不下才翻到下方），免右键即可标红 / 高亮 / 评论 / 标签 / AI 解释；
 * - 工具条是编辑器 DOM 之外的独立 fixed 元素，不向 ProseMirror 视图插入任何节点（批注零污染铁律）；
 * - 按下时拦截默认行为：点按钮不抢编辑器焦点、不丢选区。
 */

export type SelectionToolbarAction = 'red' | 'yellow' | 'clear' | 'comment' | 'tag' | 'explain' | 'more';

export interface SelectionToolbarActionDef {
  action: SelectionToolbarAction;
  label: string;
  title: string;
  kind: 'swatch' | 'clear' | 'icon' | 'more';
  /** 仅在支持行内标记的模式（富文本 Markdown / HTML 预览）下出现 */
  richOnly: boolean;
  /** 仅当当前选区存在已有批注时出现 */
  clearOnly?: boolean;
}

export interface SelectionRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** 水平对齐锚点 X（正向取 right，反向取 left；未传时退回 right） */
  anchorX?: number;
}

export interface Point {
  x: number;
  y: number;
}

export const SELECTION_TOOLBAR_ACTIONS: readonly SelectionToolbarActionDef[] = [
  { action: 'red', label: 'A', title: '标红 (⌘⇧R)', kind: 'swatch', richOnly: true },
  { action: 'yellow', label: 'A', title: '荧光高亮 (⌘⇧H)', kind: 'swatch', richOnly: true },
  { action: 'clear', label: '✕', title: '清除标记', kind: 'clear', richOnly: false, clearOnly: true },
  { action: 'comment', label: '💬', title: '添加评论 (⌘⇧M)', kind: 'icon', richOnly: false },
  { action: 'tag', label: '🏷️', title: '添加标签 (⌘⇧T)', kind: 'icon', richOnly: false },
  { action: 'explain', label: '💡', title: 'AI 生成解释 (⌘⇧E)', kind: 'icon', richOnly: false },
  { action: 'more', label: '⋯', title: '更多（完整菜单）', kind: 'more', richOnly: false }
];

/** 选中文本至少要有一个非空白字符才值得弹出工具条 */
export function hasSelectableText(text: string): boolean {
  return Boolean(text && text.trim());
}

/**
 * 计算工具条位置：优先贴在选区松手端上方（不遮挡紧接着要编辑的下一行），
 * 顶部空间不足时翻到选区下方；水平方向以 anchorX 为中心，垂直与水平均夹紧在视口内。
 */
export function placeSelectionToolbar(
  sel: SelectionRect,
  barWidth: number,
  barHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  gap = 8,
  margin = 8
): Point & { above: boolean } {
  const anchorX = typeof sel.anchorX === 'number' && Number.isFinite(sel.anchorX) ? sel.anchorX : sel.right;
  const maxLeft = Math.max(margin, viewportWidth - barWidth - margin);
  const left = Math.min(Math.max(margin, anchorX - barWidth / 2), maxLeft);

  const maxTop = Math.max(margin, viewportHeight - barHeight - margin);
  const aboveTop = sel.top - gap - barHeight;
  if (aboveTop >= margin) return { x: left, y: Math.min(aboveTop, maxTop), above: true };

  const belowTop = Math.min(Math.max(margin, sel.bottom + gap), maxTop);
  return { x: left, y: belowTop, above: false };
}

/** 判断 DOM 选区是否为反向划选（从下往上 / 从右往左） */
export function isDomSelectionBackward(sel: Selection): boolean {
  if (!sel.anchorNode || !sel.focusNode) return false;
  if (sel.anchorNode === sel.focusNode) return sel.focusOffset < sel.anchorOffset;
  const pos = sel.anchorNode.compareDocumentPosition(sel.focusNode);
  return Boolean(pos & Node.DOCUMENT_POSITION_PRECEDING);
}

/**
 * 从 DOM Range 的多行矩形里按选区方向取出松手端所在行：
 * - 正向选区取最后一行非空矩形（anchorX = right）；
 * - 反向选区取第一行非空矩形（anchorX = left）。
 */
export function pickBoundaryLineRect(rects: DOMRectList | DOMRect[], backward = false): SelectionRect | null {
  if (backward) {
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (r && (r.width > 0 || r.height > 0)) {
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, anchorX: r.left };
      }
    }
    return null;
  }
  for (let i = rects.length - 1; i >= 0; i--) {
    const r = rects[i];
    if (r && (r.width > 0 || r.height > 0)) {
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, anchorX: r.right };
    }
  }
  return null;
}

/**
 * 从一段 DOM Range 的若干行矩形里取「最后一行」的矩形（兼容封装）。
 */
export function pickLastLineRect(rects: DOMRectList | DOMRect[]): SelectionRect | null {
  return pickBoundaryLineRect(rects, false);
}

/** 校验选区矩形是否仍在可视滚动容器范围内 */
export function isRectVisibleInViewport(
  rect: SelectionRect,
  bounds: { top: number; bottom: number; left: number; right: number },
  pad = 4
): boolean {
  return (
    rect.bottom > bounds.top + pad &&
    rect.top < bounds.bottom - pad &&
    rect.right > bounds.left &&
    rect.left < bounds.right
  );
}

/**
 * 把沙箱 iframe 上报的选区矩形（iframe 视口坐标）换算成宿主视口坐标。
 * iframe 内容不可信：四个分量必须全是有限数字，若已滚出 iframe 可视区则返回 null；
 * 越界但仍可见的分量夹紧到 iframe 范围内，可选的 anchorX 同步换算。
 */
export function offsetFrameSelectionRect(raw: unknown, frame: SelectionRect): SelectionRect | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const left = num(r.left);
  const right = num(r.right);
  const top = num(r.top);
  const bottom = num(r.bottom);
  if (left === null || right === null || top === null || bottom === null) return null;

  const frameWidth = Math.max(0, frame.right - frame.left);
  const frameHeight = Math.max(0, frame.bottom - frame.top);
  if (bottom <= 4 || top >= frameHeight - 4) return null;

  const clampX = (v: number) => frame.left + Math.min(Math.max(v, 0), frameWidth);
  const clampY = (v: number) => frame.top + Math.min(Math.max(v, 0), frameHeight);
  const out: SelectionRect = { left: clampX(left), right: clampX(right), top: clampY(top), bottom: clampY(bottom) };
  const anchorX = num(r.anchorX);
  if (anchorX !== null) out.anchorX = clampX(anchorX);
  return out;
}

const TEXTAREA_MIRROR_MAX_OFFSET = 60_000;
let textareaMirrorEl: HTMLDivElement | null = null;

function getTextareaMirror(): HTMLDivElement {
  if (textareaMirrorEl && textareaMirrorEl.isConnected) return textareaMirrorEl;
  const div = document.createElement('div');
  div.className = 'ml-sel-mirror';
  div.setAttribute('aria-hidden', 'true');
  document.body.appendChild(div);
  textareaMirrorEl = div;
  return div;
}

/**
 * 纯 DOM 离屏镜像测量 `<textarea>` 选区活动端（head）的视口坐标。
 * 自动兼容软折行、等宽字体、横向/纵向滚动；无布局环境（如 jsdom）或超长文本时返回 null。
 */
export function measureTextareaSelectionRect(ta: HTMLTextAreaElement): SelectionRect | null {
  if (ta.classList.contains('hidden') || !ta.isConnected) return null;
  const start = ta.selectionStart ?? 0;
  const end = ta.selectionEnd ?? 0;
  if (start === end) return null;

  const backward = ta.selectionDirection === 'backward';
  const activeOffset = backward ? start : end;
  if (activeOffset > TEXTAREA_MIRROR_MAX_OFFSET) return null;

  const cs = getComputedStyle(ta);
  const mirror = getTextareaMirror();
  mirror.style.cssText =
    `position:fixed;visibility:hidden;pointer-events:none;left:-99999px;top:0;` +
    `box-sizing:${cs.boxSizing};width:${ta.clientWidth}px;` +
    `padding:${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft};` +
    `border-style:solid;border-width:${cs.borderTopWidth} ${cs.borderRightWidth} ${cs.borderBottomWidth} ${cs.borderLeftWidth};` +
    `font:${cs.font};line-height:${cs.lineHeight};letter-spacing:${cs.letterSpacing};tab-size:${cs.tabSize};` +
    `white-space:${cs.whiteSpace};overflow-wrap:${cs.overflowWrap};word-break:${cs.wordBreak};`;

  const probe = document.createElement('span');
  probe.dataset.probe = 'true';
  probe.textContent = '\u200b';
  mirror.replaceChildren(document.createTextNode(ta.value.slice(0, activeOffset)), probe);

  const taRect = ta.getBoundingClientRect();
  const mirrorRect = mirror.getBoundingClientRect();
  const probeRect = probe.getBoundingClientRect();
  if (taRect.width === 0 && taRect.height === 0 && probeRect.height === 0) return null;

  const dx = probeRect.left - mirrorRect.left;
  const dy = probeRect.top - mirrorRect.top;
  const x = taRect.left + dx - ta.scrollLeft;
  const top = taRect.top + dy - ta.scrollTop;
  const lineH = parseFloat(cs.lineHeight) || probeRect.height || 20;
  return { left: x, right: x, top, bottom: top + lineH, anchorX: x };
}

export interface SelectionToolbarHost {
  /** 当前模式是否支持行内标记（富文本 Markdown / HTML 预览） */
  supportsVisualHighlight(): boolean;
  /** 当前选区是否包含已有批注（用于动态露出 ✕ 清除按钮） */
  hasSelectionAnnotation?(): boolean;
  /** 点击工具条按钮；origin 为工具条左上角坐标，anchor 为被点按钮下方锚点 */
  onAction(action: SelectionToolbarAction, origin: Point, anchor?: Point): void;
  /** 在工具条上右键：打开完整菜单 */
  onContextMenu(point: Point): void;
}

export interface SelectionToolbar {
  show(sel: SelectionRect): void;
  hide(): void;
  isVisible(): boolean;
  /** 工具条左上角坐标（隐藏时为 null） */
  origin(): Point | null;
}

export function createSelectionToolbar(root: HTMLElement, host: SelectionToolbarHost): SelectionToolbar {
  root.innerHTML = '';

  const buttons = new Map<SelectionToolbarAction, HTMLButtonElement>();
  SELECTION_TOOLBAR_ACTIONS.forEach((def, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const extraClass =
      def.kind === 'swatch' ? def.action : def.kind === 'clear' ? 'clear' : def.kind === 'more' ? 'more' : '';
    btn.className = `ml-sel-btn ${extraClass}`.trim();
    btn.dataset.selAnn = def.action;
    btn.title = def.title;
    btn.setAttribute('aria-label', def.title.replace(/\s*\(.*\)\s*$/, ''));
    btn.textContent = def.label;
    root.appendChild(btn);
    buttons.set(def.action, btn);

    // 分组分隔线：标记操作组（标红/高亮/清除） | 评论·标签·AI·更多
    const next = SELECTION_TOOLBAR_ACTIONS[index + 1];
    if (def.action === 'clear' && next) {
      const div = document.createElement('span');
      div.className = 'ml-sel-div';
      div.dataset.markGroupDiv = 'true';
      root.appendChild(div);
    }
  });

  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', '划词快捷操作');

  let currentOrigin: Point | null = null;
  let lastMoreMouseDownAt = -1;

  function clearPressed(): void {
    root.querySelectorAll('.ml-sel-btn.is-pressed').forEach((el) => el.classList.remove('is-pressed'));
  }

  function hide(): void {
    clearPressed();
    root.classList.add('hidden');
    currentOrigin = null;
  }

  function buttonAnchor(btn: HTMLButtonElement, fallbackOrigin: Point): Point {
    const r = btn.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) return { x: r.left, y: r.bottom + 4 };
    return { x: fallbackOrigin.x, y: fallbackOrigin.y + 34 };
  }

  function show(sel: SelectionRect): void {
    const rich = host.supportsVisualHighlight();
    const hasAnn = Boolean(host.hasSelectionAnnotation?.());
    SELECTION_TOOLBAR_ACTIONS.forEach((def) => {
      const visible = def.clearOnly ? hasAnn : def.richOnly ? rich : true;
      buttons.get(def.action)!.classList.toggle('hidden', !visible);
    });
    root.querySelectorAll<HTMLElement>('[data-mark-group-div]').forEach((el) => {
      el.classList.toggle('hidden', !(rich || hasAnn));
    });

    root.classList.remove('hidden');
    const placed = placeSelectionToolbar(
      sel,
      root.offsetWidth,
      root.offsetHeight,
      window.innerWidth,
      window.innerHeight
    );
    root.style.left = `${Math.round(placed.x)}px`;
    root.style.top = `${Math.round(placed.y)}px`;
    currentOrigin = { x: placed.x, y: placed.y };
  }

  // 关键：拦下默认的按下行为，否则焦点跳到按钮上，选区与编辑器焦点都会丢；
  // 对于「⋯」完整菜单，左键按下即刻（0ms）弹出并锚定按钮正下方，消除等待松手的卡顿感。
  root.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sel-ann]');
    if (!btn || !root.contains(btn)) return;
    clearPressed();
    btn.classList.add('is-pressed');
    if (btn.dataset.selAnn === 'more') {
      const origin = currentOrigin || { x: root.offsetLeft, y: root.offsetTop };
      const anchor = buttonAnchor(btn, origin);
      // 仅记录时间戳：工具条被移到 -9999px 后浏览器可能根本不派发 trailing click，
      // 绝不能用跨点击的布尔锁去吞掉用户下一次点击其他按钮的操作。
      lastMoreMouseDownAt = performance.now();
      e.stopPropagation();
      hide();
      host.onAction('more', origin, anchor);
    }
  });
  root.addEventListener('mouseup', clearPressed);
  root.addEventListener('mouseleave', clearPressed);

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sel-ann]');
    if (!btn || !root.contains(btn)) return;
    const action = btn.dataset.selAnn as SelectionToolbarAction;
    if (action === 'more' && lastMoreMouseDownAt >= 0 && performance.now() - lastMoreMouseDownAt < 400) {
      lastMoreMouseDownAt = -1;
      e.stopPropagation();
      return;
    }
    const origin = currentOrigin || { x: root.offsetLeft, y: root.offsetTop };
    const anchor = buttonAnchor(btn, origin);
    hide();
    // 宿主的 document 级点击监听会收起「点击目标不在其中」的菜单和评论框，
    // 工具条接力打开的浮层恰恰不包含本次点击目标，所以必须在这里截断冒泡。
    e.stopPropagation();
    host.onAction(action, origin, anchor);
  });

  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const point = { x: e.clientX, y: e.clientY };
    hide();
    host.onContextMenu(point);
  });

  return {
    show,
    hide,
    isVisible: () => !root.classList.contains('hidden') && currentOrigin !== null,
    origin: () => (currentOrigin ? { ...currentOrigin } : null)
  };
}
