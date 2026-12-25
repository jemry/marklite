import { Extension, type Editor } from '@tiptap/core';
import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { getDocumentSections, getSelectionBounds } from './SmartSelectAll';

export const TRAILING_PARAGRAPH_META = 'mlTrailingParagraph';

/**
 * Check whether the current selection lies entirely inside the document's leading H1 heading.
 */
export function isSelectionInLeadingH1(state: EditorState): boolean {
  const sections = getDocumentSections(state.doc);
  if (!sections.hasLeadingTitle) return false;
  const bounds = getSelectionBounds(state.selection);
  return bounds.from >= sections.titleFrom && bounds.to <= sections.titleTo;
}

/**
 * Focus a freshly created Markdown document and select the placeholder text in its leading H1
 * so the user can immediately type the document title.
 */
export function focusNewMarkdownTitle(editor: Editor): void {
  const sections = getDocumentSections(editor.state.doc);
  if (sections.hasLeadingTitle) {
    if (sections.titleFrom < sections.titleTo) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: sections.titleFrom, to: sections.titleTo })
        .run();
    } else {
      editor.chain().focus().setTextSelection(sections.titleFrom).run();
    }
    return;
  }
  editor.commands.focus('end');
}

/**
 * Move the caret from the leading H1 heading into the start of the document body.
 * If the document only contains the leading H1, appends an empty trailing paragraph
 * tagged with `TRAILING_PARAGRAPH_META` so the document is not marked dirty until typed into.
 */
export function applyMoveFromLeadingTitleToBody(
  state: EditorState,
  tr: Transaction
): boolean {
  const sections = getDocumentSections(state.doc);
  if (!sections.hasLeadingTitle) return false;

  if (sections.hasBody) {
    const firstText =
      Selection.findFrom(state.doc.resolve(sections.bodyStart), 1, true) ??
      Selection.findFrom(state.doc.resolve(sections.bodyStart), 1, false);
    if (firstText && firstText.from >= sections.bodyStart) {
      tr.setSelection(firstText).scrollIntoView();
      return true;
    }
  }

  const last = state.doc.lastChild;
  if (last && last.type.name === 'paragraph' && last.content.size === 0) {
    tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)).scrollIntoView();
    return true;
  }

  const paraType = state.schema.nodes.paragraph;
  if (!paraType) return false;
  tr.insert(tr.doc.content.size, paraType.create());
  tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)).scrollIntoView();
  tr.setMeta(TRAILING_PARAGRAPH_META, true);
  return true;
}

function insertTwoSpaces(editor: Editor): boolean {
  return editor.commands.command(({ tr, dispatch }) => {
    if (dispatch) {
      tr.insertText('  ');
    }
    return true;
  });
}

function outdentBeforeCaret(editor: Editor): boolean {
  const { state, view } = editor;
  const { from, to } = state.selection;
  if (from !== to) return true;
  const $from = state.selection.$from;
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
  const match = textBefore.match(/( {1,2}|\t)$/);
  if (match) {
    const len = match[0].length;
    view.dispatch(state.tr.delete(from - len, from));
  }
  return true;
}

/**
 * Unified Tab / Shift-Tab behavior inside the Markdown WYSIWYG editor:
 * - Leading H1 + Tab: jumps cleanly into the document body instead of blurring the editor.
 * - Tables / lists / task lists: preserves native cell navigation and list indentation while never blurring.
 * - Code blocks / paragraphs: inserts/removes 2-space indentation instead of blurring.
 * - Other headings: stays focused inside the heading without moving focus away.
 */
export const EditorTabBehaviorExtension = Extension.create({
  name: 'editorTabBehavior',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const { editor } = this;
        const { state } = editor;

        // 1. Leading H1 title -> jump into body
        if (isSelectionInLeadingH1(state)) {
          return editor.commands.command(({ state: s, tr, dispatch }) => {
            const ok = applyMoveFromLeadingTitleToBody(s, tr);
            if (ok && dispatch) dispatch(tr);
            return true;
          });
        }

        // 2. Inside a table -> next cell (never blur out of the editor)
        if (editor.isActive('table')) {
          editor.commands.goToNextCell();
          return true;
        }

        // 3. Inside a task list or regular list -> sink item (never blur)
        if (editor.isActive('taskItem')) {
          editor.commands.sinkListItem('taskItem');
          return true;
        }
        if (editor.isActive('listItem')) {
          editor.commands.sinkListItem('listItem');
          return true;
        }

        // 4. Inside a code block -> insert 2 spaces
        if (editor.isActive('codeBlock')) {
          return insertTwoSpaces(editor);
        }

        // 5. Inside a non-leading heading -> keep focus in editor
        if (editor.isActive('heading')) {
          return true;
        }

        // 6. Regular paragraph / blockquote -> insert 2-space indent, never blur
        return insertTwoSpaces(editor);
      },
      'Shift-Tab': () => {
        const { editor } = this;
        const { state } = editor;

        // 1. Leading H1 -> stay focused
        if (isSelectionInLeadingH1(state)) {
          return true;
        }

        // 2. Inside a table -> previous cell
        if (editor.isActive('table')) {
          editor.commands.goToPreviousCell();
          return true;
        }

        // 3. Inside a task list or regular list -> lift item
        if (editor.isActive('taskItem')) {
          editor.commands.liftListItem('taskItem');
          return true;
        }
        if (editor.isActive('listItem')) {
          editor.commands.liftListItem('listItem');
          return true;
        }

        // 4. Inside a code block or paragraph -> outdent up to 2 spaces
        if (editor.isActive('codeBlock') || !editor.isActive('heading')) {
          return outdentBeforeCaret(editor);
        }

        return true;
      }
    };
  }
});
