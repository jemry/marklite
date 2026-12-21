import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  AllSelection,
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState
} from '@tiptap/pm/state';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    smartSelectAll: {
      /**
       * Two-stage Select All in Markdown WYSIWYG mode:
       * selects the leading H1 title or body on the first press, then expands to the whole document.
       */
      smartSelectAll: () => ReturnType;
    };
  }
}

export interface DocumentSections {
  hasLeadingTitle: boolean;
  titleFrom: number;
  titleTo: number;
  bodyStart: number;
  docEnd: number;
  hasBody: boolean;
}

/**
 * Inspect whether `doc` begins with an H1 heading (treated as the document title)
 * and compute the ProseMirror position boundaries separating title and body.
 */
export function getDocumentSections(doc: PMNode): DocumentSections {
  const docEnd = doc.content.size;
  if (doc.childCount > 0) {
    const first = doc.firstChild;
    if (first && first.type.name === 'heading' && first.attrs?.level === 1) {
      return {
        hasLeadingTitle: true,
        titleFrom: 1,
        titleTo: first.nodeSize - 1,
        bodyStart: first.nodeSize,
        docEnd,
        hasBody: doc.childCount > 1
      };
    }
  }
  return {
    hasLeadingTitle: false,
    titleFrom: 0,
    titleTo: 0,
    bodyStart: 0,
    docEnd,
    hasBody: doc.childCount > 0
  };
}

/**
 * Return the true min/max span across all ranges in `sel`.
 * Multi-range selections (such as `CellSelection`) only expose the first range via `sel.from`/`sel.to`.
 */
export function getSelectionBounds(sel: Selection): { from: number; to: number } {
  let from = sel.from;
  let to = sel.to;
  for (const r of sel.ranges) {
    if (r.$from.pos < from) from = r.$from.pos;
    if (r.$to.pos > to) to = r.$to.pos;
  }
  return { from, to };
}

interface BodySelectionResult {
  selection: Selection;
  effectiveFrom: number;
  effectiveTo: number;
}

function createBodySelection(doc: PMNode, bodyStart: number): BodySelectionResult | null {
  if (bodyStart >= doc.content.size) {
    return null;
  }

  const firstText = Selection.findFrom(doc.resolve(bodyStart), 1, true);
  const lastText = Selection.findFrom(doc.resolve(doc.content.size), -1, true);
  const hasBodyText = Boolean(
    firstText &&
      lastText &&
      firstText.from >= bodyStart &&
      lastText.to >= bodyStart &&
      firstText.from <= lastText.to
  );

  // When the entire body is a single table, prosemirror-tables normalizes a NodeSelection
  // into a full-table CellSelection whose bounds cover the inner cell endpoints.
  if (doc.childCount === 2 && doc.child(1).type.name === 'table') {
    return {
      selection: NodeSelection.create(doc, bodyStart),
      effectiveFrom: hasBodyText ? firstText!.from : bodyStart,
      effectiveTo: hasBodyText ? lastText!.to : doc.content.size
    };
  }

  if (hasBodyText) {
    return {
      selection: TextSelection.create(doc, firstText!.from, lastText!.to),
      effectiveFrom: firstText!.from,
      effectiveTo: lastText!.to
    };
  }

  if (doc.childCount === 2) {
    const firstAny = Selection.findFrom(doc.resolve(bodyStart), 1, false);
    if (firstAny && firstAny.from >= bodyStart) {
      return {
        selection: firstAny,
        effectiveFrom: firstAny.from,
        effectiveTo: firstAny.to
      };
    }
  }

  return null;
}

/**
 * Compute the next ProseMirror selection for two-stage Select All.
 */
export function computeSmartSelectAll(state: EditorState): Selection {
  const { doc, selection: sel } = state;
  const sections = getDocumentSections(doc);

  if (!sections.hasLeadingTitle || sel instanceof AllSelection) {
    return new AllSelection(doc);
  }

  const bounds = getSelectionBounds(sel);

  // Inside leading H1 title
  if (bounds.to < sections.bodyStart || (bounds.from === 0 && bounds.to === sections.bodyStart)) {
    if (
      sections.titleFrom < sections.titleTo &&
      (bounds.from > sections.titleFrom || bounds.to < sections.titleTo)
    ) {
      return TextSelection.create(doc, sections.titleFrom, sections.titleTo);
    }
    return new AllSelection(doc);
  }

  // Inside body (everything after leading H1)
  if (bounds.from >= sections.bodyStart) {
    const bodyTarget = createBodySelection(doc, sections.bodyStart);
    if (!bodyTarget) {
      return new AllSelection(doc);
    }
    if (bounds.from <= bodyTarget.effectiveFrom && bounds.to >= bodyTarget.effectiveTo) {
      return new AllSelection(doc);
    }
    return bodyTarget.selection;
  }

  // Cross-boundary selection (spans both leading H1 and body)
  return new AllSelection(doc);
}

/**
 * TipTap Extension overriding `Mod-a` (`⌘A` on macOS, `Ctrl+A` elsewhere) to distinguish
 * the leading H1 title from the document body while leaving macOS `Ctrl-a` intact.
 */
export const SmartSelectAllExtension = Extension.create({
  name: 'smartSelectAll',
  priority: 1000,
  addCommands() {
    return {
      smartSelectAll:
        () =>
        ({ state, tr, dispatch }) => {
          const nextSelection = computeSmartSelectAll(state);
          if (dispatch) {
            tr.setSelection(nextSelection);
          }
          return true;
        }
    };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-a': () => this.editor.commands.smartSelectAll()
    };
  }
});
