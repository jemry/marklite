import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Markdown } from 'tiptap-markdown';
import {
  EditorTabBehaviorExtension,
  TRAILING_PARAGRAPH_META,
  focusNewMarkdownTitle,
  isSelectionInLeadingH1
} from '../EditorTabBehavior';

function createEditor(markdown: string, onUpdate?: (meta: unknown) => void) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = new Editor({
    element: el,
    extensions: [
      StarterKit,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      EditorTabBehaviorExtension,
      Markdown.configure({ html: true, tightLists: true, bulletListMarker: '-' })
    ],
    content: markdown,
    onUpdate: ({ transaction }) => {
      onUpdate?.(transaction.getMeta(TRAILING_PARAGRAPH_META));
    }
  });
  return {
    editor,
    cleanup: () => {
      editor.destroy();
      el.remove();
    }
  };
}

function pressTab(editor: Editor, shiftKey = false): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true
  });
  return editor.view.someProp('handleKeyDown', f => f(editor.view, event)) || event.defaultPrevented;
}

describe('EditorTabBehavior (new doc title focus & Tab anti-blur)', () => {
  it('selects leading H1 placeholder text when focusing a newly created Markdown document', () => {
    const { editor, cleanup } = createEditor('# 2026-12-25-1320\n\n');
    try {
      focusNewMarkdownTitle(editor);
      const { from, to } = editor.state.selection;
      expect(editor.state.doc.textBetween(from, to)).toBe('2026-12-25-1320');
      expect(isSelectionInLeadingH1(editor.state)).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('jumps from leading H1 into a freshly appended body paragraph on Tab without marking dirty', () => {
    const updateMetas: unknown[] = [];
    const { editor, cleanup } = createEditor('# 会议纪要\n\n', (meta) => updateMetas.push(meta));
    try {
      focusNewMarkdownTitle(editor);
      const handled = pressTab(editor);
      expect(handled).toBe(true);
      expect(isSelectionInLeadingH1(editor.state)).toBe(false);
      expect(editor.state.doc.childCount).toBe(2);
      expect(editor.state.doc.child(1).type.name).toBe('paragraph');
      expect(updateMetas).toEqual([true]);
    } finally {
      cleanup();
    }
  });

  it('jumps from leading H1 into existing body paragraph on Tab without inserting extra blocks', () => {
    const { editor, cleanup } = createEditor('# 标题\n\n第一段正文\n');
    try {
      focusNewMarkdownTitle(editor);
      const handled = pressTab(editor);
      expect(handled).toBe(true);
      expect(isSelectionInLeadingH1(editor.state)).toBe(false);
      expect(editor.state.doc.childCount).toBe(2);
      expect(editor.state.selection.$from.parent.textContent).toBe('第一段正文');
    } finally {
      cleanup();
    }
  });

  it('intercepts Shift-Tab in leading H1 so focus never escapes the editor', () => {
    const { editor, cleanup } = createEditor('# 标题\n\n正文');
    try {
      focusNewMarkdownTitle(editor);
      expect(pressTab(editor, true)).toBe(true);
      expect(isSelectionInLeadingH1(editor.state)).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('indents and outdents with 2 spaces inside a regular paragraph instead of blurring', () => {
    const { editor, cleanup } = createEditor('# 标题\n\nhello');
    try {
      editor.commands.focus('end');
      expect(pressTab(editor)).toBe(true);
      expect(editor.state.doc.child(1).textContent).toBe('hello  ');
      expect(pressTab(editor, true)).toBe(true);
      expect(editor.state.doc.child(1).textContent).toBe('hello');
    } finally {
      cleanup();
    }
  });

  it('inserts and removes 2 spaces inside a code block on Tab / Shift-Tab', () => {
    const { editor, cleanup } = createEditor('```ts\nconst x = 1;\n```');
    try {
      editor.commands.focus('end');
      expect(editor.isActive('codeBlock')).toBe(true);
      expect(pressTab(editor)).toBe(true);
      expect(editor.state.doc.firstChild?.textContent).toBe('const x = 1;  ');
      expect(pressTab(editor, true)).toBe(true);
      expect(editor.state.doc.firstChild?.textContent).toBe('const x = 1;');
    } finally {
      cleanup();
    }
  });

  it('preserves table cell navigation on Tab / Shift-Tab without blurring', () => {
    const { editor, cleanup } = createEditor('| A | B |\n| - | - |\n| 1 | 2 |\n');
    try {
      editor.commands.setTextSelection(4);
      expect(editor.isActive('table')).toBe(true);
      expect(pressTab(editor)).toBe(true);
      expect(editor.state.selection.$from.parent.textContent).toBe('B');
      expect(pressTab(editor, true)).toBe(true);
      expect(editor.state.selection.$from.parent.textContent).toBe('A');
    } finally {
      cleanup();
    }
  });
});
