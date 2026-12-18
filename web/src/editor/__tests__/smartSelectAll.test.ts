import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { AllSelection, NodeSelection } from '@tiptap/pm/state';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { Markdown } from 'tiptap-markdown';
import { SmartSelectAllExtension, getDocumentSections, getSelectionBounds } from '../SmartSelectAll';

function createTestEditor(content: string): Editor {
  return new Editor({
    extensions: [
      StarterKit,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown.configure({ html: true, tightLists: true, bulletListMarker: '-' }),
      SmartSelectAllExtension
    ],
    content
  });
}

function findTextPos(ed: Editor, needle: string): number {
  let found = -1;
  ed.state.doc.descendants((node, pos) => {
    if (found !== -1) return false;
    if (node.isText && node.text) {
      const idx = node.text.indexOf(needle);
      if (idx !== -1) {
        found = pos + idx;
        return false;
      }
    }
    return true;
  });
  return found;
}

function selectedText(ed: Editor): string {
  const { from, to } = getSelectionBounds(ed.state.selection);
  return ed.state.doc.textBetween(from, to, '\n');
}

describe('SmartSelectAll (two-stage title vs body Select All)', () => {
  it('1. Cursor in leading H1: 1st selects only title text, 2nd selects AllSelection, 3rd stays AllSelection', () => {
    const ed = createTestEditor('# 文档标题\n\n第一段正文\n\n第二段正文');
    const pos = findTextPos(ed, '标题');
    ed.commands.setTextSelection(pos);

    const sections = getDocumentSections(ed.state.doc);
    expect(sections.hasLeadingTitle).toBe(true);

    // 1st press: only title text
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(false);
    expect(ed.state.selection.from).toBe(sections.titleFrom);
    expect(ed.state.selection.to).toBe(sections.titleTo);
    expect(selectedText(ed)).toBe('文档标题');

    // 2nd press: whole document
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    // 3rd press: stays AllSelection
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('2. Partial selection inside leading H1: 1st selects full title, 2nd selects AllSelection', () => {
    const ed = createTestEditor('# 文档标题\n\n正文内容');
    const pos = findTextPos(ed, '标题');
    ed.commands.setTextSelection({ from: pos, to: pos + 1 });

    ed.commands.smartSelectAll();
    expect(selectedText(ed)).toBe('文档标题');
    expect(ed.state.selection instanceof AllSelection).toBe(false);

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('3. Cursor in body (paragraph, H2, list item, code block): 1st selects all body excluding H1, 2nd selects AllSelection', () => {
    const md = [
      '# 主标题',
      '',
      '第一段正文',
      '',
      '## 二级标题',
      '',
      '- 列表项 A',
      '- 列表项 B',
      '',
      '```ts',
      'const x = 1;',
      '```'
    ].join('\n');

    for (const needle of ['第一段', '二级标题', '列表项 A', 'const x']) {
      const ed = createTestEditor(md);
      const pos = findTextPos(ed, needle);
      expect(pos).toBeGreaterThan(0);
      ed.commands.setTextSelection(pos);

      ed.commands.smartSelectAll();
      expect(ed.state.selection instanceof AllSelection).toBe(false);
      const txt = selectedText(ed);
      expect(txt).not.toContain('主标题');
      expect(txt).toContain('第一段正文');
      expect(txt).toContain('二级标题');
      expect(txt).toContain('列表项 A');
      expect(txt).toContain('const x = 1;');

      ed.commands.smartSelectAll();
      expect(ed.state.selection instanceof AllSelection).toBe(true);

      ed.destroy();
    }
  });

  it('4. Deleting after Stage 1 preserves the untouched section', () => {
    // Delete body after Stage 1 body selection -> leading H1 stays untouched
    const ed1 = createTestEditor('# 保留的标题\n\n第一段\n\n第二段');
    ed1.commands.setTextSelection(findTextPos(ed1, '第一段'));
    ed1.commands.smartSelectAll();
    ed1.commands.deleteSelection();
    expect(ed1.state.doc.firstChild?.type.name).toBe('heading');
    expect(ed1.state.doc.firstChild?.textContent).toBe('保留的标题');
    expect(ed1.state.doc.textContent).toBe('保留的标题');
    ed1.destroy();

    // Delete title after Stage 1 title selection -> H1 node & body remain intact
    const ed2 = createTestEditor('# 待删标题\n\n正文仍在');
    ed2.commands.setTextSelection(findTextPos(ed2, '标题'));
    ed2.commands.smartSelectAll();
    ed2.commands.deleteSelection();
    expect(ed2.state.doc.firstChild?.type.name).toBe('heading');
    expect(ed2.state.doc.firstChild?.attrs.level).toBe(1);
    expect(ed2.state.doc.firstChild?.textContent).toBe('');
    expect(ed2.state.doc.textContent).toContain('正文仍在');
    ed2.destroy();
  });

  it('5. Document without leading H1 selects AllSelection on the 1st press', () => {
    const cases = [
      { md: '普通第一段\n\n第二段', needle: '普通' },
      { md: '## 二级标题开头\n\n正文', needle: '正文' },
      { md: '前导段落\n\n# 后续的一级标题\n\n末尾正文', needle: '后续' }
    ];

    for (const c of cases) {
      const ed = createTestEditor(c.md);
      ed.commands.setTextSelection(findTextPos(ed, c.needle));
      ed.commands.smartSelectAll();
      expect(ed.state.selection instanceof AllSelection).toBe(true);
      ed.destroy();
    }
  });

  it('6. Heading-only document: 1st selects title text, 2nd selects AllSelection', () => {
    const ed = createTestEditor('# 只有标题');
    ed.commands.setTextSelection(findTextPos(ed, '只有'));

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(false);
    expect(selectedText(ed)).toBe('只有标题');

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('7. Empty leading H1: cursor in empty H1 expands directly to AllSelection; cursor in body selects body then AllSelection', () => {
    const ed = createTestEditor('<h1></h1><p>正文内容</p>');
    expect(ed.state.doc.firstChild?.type.name).toBe('heading');
    expect(ed.state.doc.firstChild?.textContent).toBe('');

    // Cursor inside empty H1 -> expands directly to AllSelection
    ed.commands.setTextSelection(1);
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    // Cursor inside body -> 1st selects body, 2nd selects AllSelection
    ed.commands.setTextSelection(findTextPos(ed, '正文内容'));
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(false);
    expect(selectedText(ed)).toBe('正文内容');

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('8. Leading H1 + empty body paragraph: cursor in empty paragraph expands to AllSelection; cursor in H1 selects title then AllSelection', () => {
    const ed = createTestEditor('<h1>标题</h1><p></p>');
    const sections = getDocumentSections(ed.state.doc);
    expect(sections.hasLeadingTitle).toBe(true);

    // Cursor in empty trailing paragraph -> expands directly to AllSelection
    ed.commands.setTextSelection(sections.bodyStart + 1);
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    // Cursor in H1 -> 1st selects title text, 2nd selects AllSelection
    ed.commands.setTextSelection(findTextPos(ed, '标题'));
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(false);
    expect(selectedText(ed)).toBe('标题');

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('9. Cross-boundary selection expands directly to AllSelection', () => {
    const ed = createTestEditor('# 标题文字\n\n正文内容');
    const from = findTextPos(ed, '文字');
    const to = findTextPos(ed, '内容');
    ed.commands.setTextSelection({ from, to });

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('10. Body containing only a table: 1st selects full table (excluding H1), 2nd expands to AllSelection', () => {
    const ed = createTestEditor('# 表格标题\n\n| A | B |\n| --- | --- |\n| 1 | 2 |');
    ed.commands.setTextSelection(findTextPos(ed, '1'));

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(false);
    const bounds = getSelectionBounds(ed.state.selection);
    const sections = getDocumentSections(ed.state.doc);
    expect(bounds.from).toBeGreaterThanOrEqual(sections.bodyStart);
    const txt = selectedText(ed);
    expect(txt).not.toContain('表格标题');
    expect(txt).toContain('A');
    expect(txt).toContain('2');

    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });

  it('11. Body containing only a horizontal rule: 1st selects <hr> NodeSelection, 2nd expands to AllSelection', () => {
    const ed = createTestEditor('<h1>标题</h1><hr>');
    const sections = getDocumentSections(ed.state.doc);
    expect(sections.hasLeadingTitle).toBe(true);

    // Place a GapCursor right at the start of the body (before <hr>)
    ed.view.dispatch(ed.state.tr.setSelection(new GapCursor(ed.state.doc.resolve(sections.bodyStart))));
    expect(ed.state.selection.from).toBe(sections.bodyStart);
    expect(ed.state.selection.to).toBe(sections.bodyStart);

    // 1st smartSelectAll selects the <hr> NodeSelection without touching H1
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    expect(ed.state.selection.from).toBe(sections.bodyStart);

    // 2nd smartSelectAll expands to AllSelection
    ed.commands.smartSelectAll();
    expect(ed.state.selection instanceof AllSelection).toBe(true);

    ed.destroy();
  });
});
