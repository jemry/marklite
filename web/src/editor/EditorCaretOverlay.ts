import type { Editor } from '@tiptap/core';

export interface SimpleRect {
  left: number;
  top: number;
  bottom: number;
  right?: number;
}

export interface CaretOverlayBox {
  left: number;
  top: number;
  height: number;
}

/**
 * Pure geometry computation for the editor caret overlay.
 * Anchors vertically to the real glyph bounds of an adjacent character when available
 * (immune to WebKit's upward `selectionTop` caret stretching on multi-line blocks),
 * and falls back to bottom-anchored font-sized height on empty lines.
 */
export function computeNormalizedCaretBox(params: {
  rawRect: SimpleRect;
  charRect: SimpleRect | null;
  fontSize: number;
  scrollerRect: { left: number; top: number };
  scrollLeft: number;
  scrollTop: number;
}): CaretOverlayBox {
  const { rawRect, charRect, scrollerRect, scrollLeft, scrollTop } = params;
  const fontSize = Number.isFinite(params.fontSize) && params.fontSize > 0 ? params.fontSize : 15.5;
  const height = Math.max(12, Math.round(fontSize * 1.24));

  const charHeight = charRect ? charRect.bottom - charRect.top : 0;
  const charOnSameLine = Boolean(
    charRect &&
      charHeight > 0 &&
      charHeight <= fontSize * 1.8 &&
      charRect.top >= rawRect.top - 6 &&
      charRect.bottom <= rawRect.bottom + 6
  );

  let viewportTop: number;
  if (charOnSameLine && charRect) {
    viewportTop = Math.round((charRect.top + charRect.bottom) / 2 - height / 2);
  } else {
    const rawHeight = rawRect.bottom - rawRect.top;
    if (rawHeight > height + 2) {
      // WebKit stretches multi-line carets upward from the baseline; bottom stays accurate.
      viewportTop = Math.round(rawRect.bottom - height);
    } else {
      viewportTop = Math.round((rawRect.top + rawRect.bottom) / 2 - height / 2);
    }
  }

  return {
    left: Math.round((rawRect.left - scrollerRect.left + scrollLeft) * 2) / 2,
    top: Math.round((viewportTop - scrollerRect.top + scrollTop) * 2) / 2,
    height
  };
}

function measureAdjacentCharRect(node: Node, offset: number, rawRect: SimpleRect): SimpleRect | null {
  if (node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.nodeValue ?? '';
  if (!text.length) return null;

  const trySlice = (start: number, end: number): SimpleRect | null => {
    if (start < 0 || end > text.length || start >= end) return null;
    if (/[\r\n]/.test(text.slice(start, end))) return null;
    try {
      const r = document.createRange();
      r.setStart(node, start);
      r.setEnd(node, end);
      const rects = r.getClientRects();
      const box = rects.length ? rects[rects.length - 1] : r.getBoundingClientRect();
      if (!box || box.bottom <= box.top) return null;
      if (box.top < rawRect.top - 6 || box.bottom > rawRect.bottom + 6) return null;
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    } catch {
      return null;
    }
  };

  return trySlice(offset - 1, offset) ?? trySlice(offset, offset + 1);
}

function resolveFontSizeAtNode(node: Node | null, fallbackEl: HTMLElement): number {
  const el =
    node && node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node?.parentElement ?? fallbackEl;
  const parsed = Number.parseFloat(window.getComputedStyle(el).fontSize || '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15.5;
}

export interface EditorCaretController {
  scheduleUpdate: (resetBlink?: boolean) => void;
  hide: () => void;
  destroy: () => void;
}

/**
 * Renders a crisp macOS-style caret overlay inside `scrollerEl` (as a sibling outside `.ProseMirror`)
 * whenever the WYSIWYG Markdown editor has a collapsed focused selection.
 */
export function attachEditorCaretOverlay(opts: {
  editor: Editor;
  scrollerEl: HTMLElement;
  caretEl: HTMLElement;
  isMarkdownRichActive: () => boolean;
}): EditorCaretController {
  const { editor, scrollerEl, caretEl, isMarkdownRichActive } = opts;
  let rafId: number | null = null;
  let pendingResetBlink = false;

  const hide = () => {
    caretEl.classList.add('hidden');
    caretEl.classList.remove('blinking');
    editor.view.dom.classList.remove('ml-custom-caret');
  };

  const updateNow = (resetBlink: boolean) => {
    if (!isMarkdownRichActive() || !document.hasFocus()) {
      hide();
      return;
    }
    const activeEl = document.activeElement;
    if (!editor.isFocused || !activeEl || (activeEl !== editor.view.dom && !editor.view.dom.contains(activeEl))) {
      hide();
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !sel.anchorNode || !editor.view.dom.contains(sel.anchorNode)) {
      hide();
      return;
    }

    let rawRect: SimpleRect | null = null;
    try {
      const range = sel.getRangeAt(0);
      const rects = range.getClientRects();
      for (let i = rects.length - 1; i >= 0; i -= 1) {
        const r = rects[i];
        if (r.bottom > r.top) {
          rawRect = { left: r.left, top: r.top, bottom: r.bottom };
          break;
        }
      }
    } catch {
      rawRect = null;
    }

    if (!rawRect) {
      try {
        const coords = editor.view.coordsAtPos(editor.state.selection.from);
        if (coords && coords.bottom > coords.top) {
          rawRect = { left: coords.left, top: coords.top, bottom: coords.bottom };
        }
      } catch {
        rawRect = null;
      }
    }

    if (!rawRect) {
      hide();
      return;
    }

    const charRect = measureAdjacentCharRect(sel.anchorNode, sel.anchorOffset, rawRect);
    const fontSize = resolveFontSizeAtNode(sel.anchorNode, editor.view.dom as HTMLElement);
    const scrollerRect = scrollerEl.getBoundingClientRect();
    const box = computeNormalizedCaretBox({
      rawRect,
      charRect,
      fontSize,
      scrollerRect,
      scrollLeft: scrollerEl.scrollLeft,
      scrollTop: scrollerEl.scrollTop
    });

    editor.view.dom.classList.add('ml-custom-caret');
    caretEl.style.left = `${box.left}px`;
    caretEl.style.top = `${box.top}px`;
    caretEl.style.height = `${box.height}px`;
    caretEl.classList.remove('hidden');

    if (resetBlink) {
      caretEl.classList.remove('blinking');
      void caretEl.offsetWidth;
      caretEl.classList.add('blinking');
    } else if (!caretEl.classList.contains('blinking')) {
      caretEl.classList.add('blinking');
    }
  };

  const scheduleUpdate = (resetBlink = true) => {
    if (resetBlink) pendingResetBlink = true;
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      const shouldReset = pendingResetBlink;
      pendingResetBlink = false;
      updateNow(shouldReset);
    });
  };

  const onSelectionChange = () => scheduleUpdate(true);
  const onFocus = () => scheduleUpdate(true);
  const onBlur = () => hide();
  const onResize = () => scheduleUpdate(false);
  const onCompositionUpdate = () => scheduleUpdate(true);

  document.addEventListener('selectionchange', onSelectionChange);
  editor.view.dom.addEventListener('focus', onFocus);
  editor.view.dom.addEventListener('blur', onBlur);
  editor.view.dom.addEventListener('compositionupdate', onCompositionUpdate);
  window.addEventListener('resize', onResize);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);

  return {
    scheduleUpdate,
    hide,
    destroy: () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      document.removeEventListener('selectionchange', onSelectionChange);
      editor.view.dom.removeEventListener('focus', onFocus);
      editor.view.dom.removeEventListener('blur', onBlur);
      editor.view.dom.removeEventListener('compositionupdate', onCompositionUpdate);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      hide();
    }
  };
}
